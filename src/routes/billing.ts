import { Router } from "express";
import type { Response } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { requireAuth } from "../middleware/auth.js";
import { requireTeamRole, type TeamRequest } from "../middleware/teamRole.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { monthlyCost } from "../services/proration.js";
import { createCheckout } from "../services/flutterwave.js";

const router = Router();

const checkoutSchema = z.object({
    plan: z.enum(["STARTER", "TEAM", "BUSINESS"]),
    seats: z.number().int().min(1).max(500),
});

// Start a checkout for a NEW subscription: only the OWNER
router.post(
    "/teams/:teamId/checkout",
    requireAuth,
    rateLimit("checkout", 5, 60),
    requireTeamRole("OWNER"),
    async (req: TeamRequest, res: Response) => {
        // 1. The idempotency key stops a double charge if the app retries
        const idempotencyKey = req.header("Idempotency-Key");
        if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 100) {
            return res.status(400).json({ error: "Idempotency-Key header is required" });
        }

        // 2. Check the request body
        const parsed = checkoutSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ error: "Invalid details" });
        }
        const { plan, seats } = parsed.data;

        // 3. The server works out the price. The app never sends a price.
        let amountCents: number;
        try {
            amountCents = monthlyCost(plan, seats);
        } catch {
            return res.status(400).json({ error: "This plan does not allow that many seats" });
        }

        // 4. You cannot buy fewer seats than the people already in the team
        const members = await prisma.membership.count({ where: { teamId: req.teamId! } });
        if (seats < members) {
            return res.status(400).json({ error: "Seats must cover your current members" });
        }

        // 5. A team that is already subscribed cannot start a second subscription
        const existing = await prisma.subscription.findUnique({
            where: { teamId: req.teamId! },
        });
        if (existing && existing.status !== "CANCELLED") {
            return res.status(409).json({ error: "This team already has a subscription" });
        }

        // 6. Same idempotency key again? Return the old record, do not charge twice.
        const repeated = await prisma.paymentIntent.findUnique({
            where: { idempotencyKey },
        });
        if (repeated) {
            return res.json({
                duplicate: true,
                txRef: repeated.txRef,
                status: repeated.status,
            });
        }

        // 7. Save what the customer is supposed to pay
        const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId! } });
        const txRef = `rota-${crypto.randomUUID()}`;
        await prisma.paymentIntent.create({
            data: {
                txRef,
                teamId: req.teamId!,
                userId: user.id,
                plan,
                seats,
                amountCents,
                idempotencyKey,
            },
        });

        // 8. Ask Flutterwave for the payment page
        try {
            const { link } = await createCheckout({
                txRef,
                amountCents,
                currency: "USD",
                email: user.email,
                name: user.name,
            });
            res.status(201).json({ txRef, amountCents, link });
        } catch {
            await prisma.paymentIntent.update({
                where: { txRef },
                data: { status: "FAILED" },
            });
            res.status(502).json({ error: "Payment provider is not available" });
        }
    }
);

export default router;
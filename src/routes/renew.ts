import { Router } from "express";
import type { Response } from "express";
import crypto from "node:crypto";
import { prisma } from "../lib/db.js";
import { requireAuth } from "../middleware/auth.js";
import { requireTeamRole, type TeamRequest } from "../middleware/teamRole.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { monthlyCost } from "../services/proration.js";
import { createCheckout } from "../services/flutterwave.js";

const router = Router();

// Pay for the NEXT period: only the OWNER
router.post(
    "/teams/:teamId/subscription/renew",
    requireAuth,
    rateLimit("renew", 5, 60),
    requireTeamRole("OWNER"),
    async (req: TeamRequest, res: Response) => {
        // 1. The idempotency key stops a double charge if the app retries
        const idempotencyKey = req.header("Idempotency-Key");
        if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 100) {
            return res.status(400).json({ error: "Idempotency-Key header is required" });
        }

        // 2. Same key again? Return the old record, do not charge twice.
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

        // 3. Only a subscription whose period has ended can be renewed
        const sub = await prisma.subscription.findUnique({
            where: { teamId: req.teamId! },
        });
        if (!sub || sub.status === "CANCELLED") {
            return res.status(409).json({ error: "No subscription to renew" });
        }
        if (sub.periodEnd.getTime() > Date.now()) {
            return res.status(409).json({ error: "Your period has not ended yet" });
        }

        // 4. The terms of the next period: use a pending downgrade only if it still fits
        const members = await prisma.membership.count({ where: { teamId: req.teamId! } });
        let plan = sub.pendingPlan ?? sub.plan;
        let seats = sub.pendingSeats ?? sub.seats;
        if (seats < members) {
            plan = sub.plan;
            seats = sub.seats;
        }

        let amountCents: number;
        try {
            amountCents = monthlyCost(plan, seats);
        } catch {
            return res.status(400).json({ error: "This plan does not allow that many seats" });
        }

        // 5. Save what the customer should pay, then ask for payment.
        //    The subscription changes only after the webhook confirms the payment.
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
                kind: "RENEWAL",
                idempotencyKey,
            },
        });

        try {
            const { link } = await createCheckout({
                txRef,
                amountCents,
                currency: "USD",
                email: user.email,
                name: user.name,
            });
            res.status(201).json({ txRef, amountCents, plan, seats, link });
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
import { Router } from "express";
import type { Response } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { requireAuth } from "../middleware/auth.js";
import { requireTeamRole, type TeamRequest } from "../middleware/teamRole.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { prorate } from "../services/proration.js";
import { createCheckout } from "../services/flutterwave.js";

const router = Router();
const DAY_MS = 24 * 60 * 60 * 1000;

const changeSchema = z.object({
    plan: z.enum(["STARTER", "TEAM", "BUSINESS"]),
    seats: z.number().int().min(1).max(500),
});

// Change plan or seats: only the OWNER
router.post(
    "/teams/:teamId/subscription/change",
    requireAuth,
    rateLimit("plan-change", 5, 60),
    requireTeamRole("OWNER"),
    async (req: TeamRequest, res: Response) => {
        // 1. The idempotency key stops a double charge if the app retries
        const idempotencyKey = req.header("Idempotency-Key");
        if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 100) {
            return res.status(400).json({ error: "Idempotency-Key header is required" });
        }

        // 2. Check the request body
        const parsed = changeSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ error: "Invalid details" });
        }
        const { plan, seats } = parsed.data;

        // 3. Same key again? Return the old record, do not charge twice.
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

        // 4. The team needs an ACTIVE subscription
        const sub = await prisma.subscription.findUnique({
            where: { teamId: req.teamId! },
        });
        if (!sub || sub.status !== "ACTIVE") {
            return res
                .status(409)
                .json({ error: "No active subscription. Start one with checkout." });
        }
        if (sub.plan === plan && sub.seats === seats) {
            return res.status(400).json({ error: "That is already your plan" });
        }

        // 5. You cannot have fewer seats than the people already in the team
        const members = await prisma.membership.count({ where: { teamId: req.teamId! } });
        if (seats < members) {
            return res.status(400).json({ error: "Seats must cover your current members" });
        }

        // 6. Work out the money. ROUNDING: days left are rounded UP,
        //    and every amount is rounded DOWN (see proration.ts).
        const now = new Date();
        const daysInPeriod = Math.max(
            1,
            Math.round((sub.periodEnd.getTime() - sub.periodStart.getTime()) / DAY_MS)
        );
        const daysLeft = Math.min(
            daysInPeriod,
            Math.max(0, Math.ceil((sub.periodEnd.getTime() - now.getTime()) / DAY_MS))
        );

        let result;
        try {
            result = prorate({
                from: { plan: sub.plan, seats: sub.seats },
                to: { plan, seats },
                daysLeft,
                daysInPeriod,
            });
        } catch {
            return res.status(400).json({ error: "This plan does not allow that many seats" });
        }

        // 7a. Cheaper: nothing is charged now. The change waits for the end of the period.
        if (result.applyAt === "PERIOD_END") {
            await prisma.subscription.update({
                where: { teamId: req.teamId! },
                data: { pendingPlan: plan, pendingSeats: seats },
            });
            return res.json({
                applied: "PERIOD_END",
                effectiveAt: sub.periodEnd,
                plan,
                seats,
            });
        }

        // 7b. More expensive, but the charge rounds to 0 cents: apply it at once
        if (result.chargeNowCents <= 0) {
            await prisma.subscription.update({
                where: { teamId: req.teamId! },
                data: { plan, seats, pendingPlan: null, pendingSeats: null },
            });
            return res.json({ applied: "NOW", plan, seats });
        }

        // 7c. More expensive: save what the customer should pay, then ask for payment.
        //     The plan changes only after the webhook confirms the payment.
        const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId! } });
        const txRef = `rota-${crypto.randomUUID()}`;
        await prisma.paymentIntent.create({
            data: {
                txRef,
                teamId: req.teamId!,
                userId: user.id,
                plan,
                seats,
                amountCents: result.chargeNowCents,
                kind: "CHANGE",
                idempotencyKey,
            },
        });

        try {
            const { link } = await createCheckout({
                txRef,
                amountCents: result.chargeNowCents,
                currency: "USD",
                email: user.email,
                name: user.name,
            });
            res.status(201).json({
                txRef,
                amountCents: result.chargeNowCents,
                creditCents: result.creditCents,
                costCents: result.costCents,
                link,
            });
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
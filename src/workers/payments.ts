import { Worker } from "bullmq";
import { prisma } from "../lib/db.js";
import { queueConnection } from "../lib/queue.js";
import { verifyByReference } from "../services/flutterwave.js";

const PERIOD_DAYS = 30;

async function markEventDone(eventKey: string) {
    await prisma.webhookEvent.update({
        where: { eventKey },
        data: { processedAt: new Date() },
    });
}

// Handle one webhook event. If it throws, BullMQ retries with a growing delay.
export async function handlePaymentEvent(eventKey: string, txRef: string) {
    const intent = await prisma.paymentIntent.findUnique({ where: { txRef } });

    // A payment we never asked for: ignore it
    if (!intent) {
        await markEventDone(eventKey);
        return "unknown-reference";
    }

    // Already paid: nothing to do (safe to run twice)
    if (intent.status === "PAID") {
        await markEventDone(eventKey);
        return "already-paid";
    }

    // Ask Flutterwave directly. Do NOT trust the webhook body for money.
    const verified = await verifyByReference(txRef);
    if (!verified) {
        throw new Error("Could not verify the payment with Flutterwave"); // retry
    }

    if (verified.status === "failed") {
        await prisma.paymentIntent.update({
            where: { id: intent.id },
            data: { status: "FAILED" },
        });
        await markEventDone(eventKey);
        return "payment-failed";
    }

    // The payment must be successful AND match what we expected
    const matches =
        verified.status === "successful" &&
        verified.txRef === intent.txRef &&
        verified.amountCents === intent.amountCents &&
        verified.currency === intent.currency;

    if (!matches) {
        console.error("payment did not match", { txRef, status: verified.status });
        await markEventDone(eventKey);
        return "not-valid";
    }

    // Everything below happens together, or not at all
    await prisma.$transaction(async (tx) => {
        const now = new Date();
        const periodEnd = new Date(now.getTime() + PERIOD_DAYS * 24 * 60 * 60 * 1000);

        // Only the first worker flips the payment to PAID
        const flipped = await tx.paymentIntent.updateMany({
            where: { id: intent.id, status: { not: "PAID" } },
            data: { status: "PAID", paidAt: now },
        });
        if (flipped.count === 0) {
            return;
        }

        if (intent.kind === "CHANGE") {
            // A plan change in the middle of a period: keep the SAME period dates
            await tx.subscription.update({
                where: { teamId: intent.teamId },
                data: {
                    plan: intent.plan,
                    seats: intent.seats,
                    status: "ACTIVE",
                    pendingPlan: null,
                    pendingSeats: null,
                },
            });
        } else {
            // A new subscription: start a new period
            await tx.subscription.upsert({
                where: { teamId: intent.teamId },
                create: {
                    teamId: intent.teamId,
                    plan: intent.plan,
                    seats: intent.seats,
                    status: "ACTIVE",
                    periodStart: now,
                    periodEnd,
                },
                update: {
                    plan: intent.plan,
                    seats: intent.seats,
                    status: "ACTIVE",
                    periodStart: now,
                    periodEnd,
                    pendingPlan: null,
                    pendingSeats: null,
                    graceEndsAt: null,
                },
            });
        }

        // The ledger row. The unique key stops a second row for the same payment.
        await tx.ledgerEntry.create({
            data: {
                teamId: intent.teamId,
                type: "CHARGE",
                amountCents: intent.amountCents,
                currency: intent.currency,
                description:
                    intent.kind === "CHANGE"
                        ? `Plan change to ${intent.plan}, ${intent.seats} seats`
                        : intent.kind === "RENEWAL"
                            ? `Renewal ${intent.plan}, ${intent.seats} seats`
                            : `Subscription ${intent.plan}, ${intent.seats} seats`,
                idempotencyKey: `charge:${intent.txRef}`,
                providerRef: intent.txRef,
            },
        });

        await tx.webhookEvent.update({
            where: { eventKey },
            data: { processedAt: now },
        });
    });

    return "paid";
}

export function startPaymentWorker() {
    const worker = new Worker(
        "flutterwave-webhooks",
        async (job) => handlePaymentEvent(job.data.eventKey, job.data.txRef),
        { connection: queueConnection, concurrency: 5 }
    );

    worker.on("completed", (job, result) => {
        console.log(`webhook job ${job.id} finished: ${result}`);
    });
    worker.on("failed", (job, err) => {
        console.error(`webhook job ${job?.id} failed (attempt ${job?.attemptsMade}):`, err.message);
    });

    return worker;
}
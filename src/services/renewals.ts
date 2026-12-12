import { prisma } from "../lib/db.js";
import { queueNotification } from "../lib/notify.js";

export const GRACE_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

// Tell every owner of a team. A queue problem must never break the renewal.
async function notifyOwners(teamId: string, title: string, body: string) {
    try {
        const owners = await prisma.membership.findMany({
            where: { teamId, role: "OWNER" },
            select: { userId: true },
        });
        await Promise.allSettled(
            owners.map((o) =>
                queueNotification({
                    userId: o.userId,
                    type: "BILLING",
                    title,
                    body,
                    data: { screen: "billing", id: teamId },
                    urgent: true, // billing notices ignore quiet hours
                })
            )
        );
    } catch (err) {
        console.error("could not queue billing notification:", err);
    }
}

// The state machine for renewals. "now" is a parameter, so tests can use fake dates.
export async function processRenewals(now: Date = new Date()) {
    const result = { pastDue: 0, restricted: 0 };

    // 1. The period ended and nobody renewed: start the grace period
    const ended = await prisma.subscription.findMany({
        where: { status: "ACTIVE", periodEnd: { lte: now } },
    });
    for (const sub of ended) {
        const graceEndsAt = new Date(now.getTime() + GRACE_DAYS * DAY_MS);
        // The status check inside the update means only ONE run can win
        const flipped = await prisma.subscription.updateMany({
            where: { id: sub.id, status: "ACTIVE" },
            data: { status: "PAST_DUE", graceEndsAt },
        });
        if (flipped.count === 1) {
            result.pastDue++;
            await notifyOwners(
                sub.teamId,
                "Payment due",
                `Your subscription period ended. Please renew within ${GRACE_DAYS} days to keep full access.`
            );
        }
    }

    // 2. The grace period ended and still nobody paid: restrict access
    const overdue = await prisma.subscription.findMany({
        where: { status: "PAST_DUE", graceEndsAt: { lte: now } },
    });
    for (const sub of overdue) {
        const flipped = await prisma.subscription.updateMany({
            where: { id: sub.id, status: "PAST_DUE" },
            data: { status: "RESTRICTED" },
        });
        if (flipped.count === 1) {
            result.restricted++;
            await notifyOwners(
                sub.teamId,
                "Access restricted",
                "Your grace period has ended. Renew your subscription to restore access."
            );
        }
    }

    return result;
}
import { Router } from "express";
import type { Response } from "express";
import { prisma } from "../lib/db.js";
import { requireAuth } from "../middleware/auth.js";
import { requireTeamRole } from "../middleware/teamRole.js";
import type { TeamRequest } from "../middleware/teamRole.js";
import { decideSwapSchema } from "../schemas/swap.js";
import { invalidate, cacheKeys } from "../lib/cache.js";
import { queueNotification } from "../lib/notify.js";

// mergeParams lets this file read :teamId from the address
const router = Router({ mergeParams: true });

router.use(requireAuth);

// 1. ASK to swap a shift: any member, but only for their OWN shift
router.post(
    "/shifts/:shiftId/swap-requests",
    requireTeamRole("OWNER", "MANAGER", "STAFF"),
    async (req: TeamRequest, res: Response) => {
        const shift = await prisma.shift.findFirst({
            where: { id: String(req.params.shiftId), teamId: req.teamId! },
        });
        if (!shift) {
            return res.status(404).json({ error: "Shift not found" });
        }
        if (shift.assignedTo !== req.userId) {
            return res.status(403).json({ error: "You can only swap your own shifts" });
        }

        // Only one open request per shift
        const open = await prisma.swapRequest.findFirst({
            where: { shiftId: shift.id, status: "PENDING" },
        });
        if (open) {
            return res.status(409).json({ error: "A request is already open" });
        }

        const swap = await prisma.swapRequest.create({
            data: { teamId: req.teamId!, shiftId: shift.id, requestedBy: req.userId! },
        });
        // Tell the owners and managers (not the person who asked)
        try {
            const managers = await prisma.membership.findMany({
                where: {
                    teamId: req.teamId!,
                    role: { in: ["OWNER", "MANAGER"] },
                    userId: { not: req.userId! },
                },
                select: { userId: true },
            });
            const results = await Promise.allSettled(
                managers.map((m) =>
                    queueNotification({
                        userId: m.userId,
                        type: "SWAP",
                        title: "Swap request",
                        body: "A team member asked to swap a shift.",
                        data: { screen: "swap", id: swap.id },
                    })
                )
            );
            if (results.some((r) => r.status === "rejected")) {
                console.error("some swap notifications could not be queued");
            }
        } catch (err) {
            // The request is already saved. A queue problem must not break it.
            console.error("could not queue swap notifications:", err);
        }
        res.status(201).json({ swap });
    }
);

// 2. LIST open requests: only OWNER and MANAGER
router.get(
    "/swap-requests",
    requireTeamRole("OWNER", "MANAGER"),
    async (req: TeamRequest, res: Response) => {
        const rows = await prisma.swapRequest.findMany({
            where: { teamId: req.teamId!, status: "PENDING" },
            orderBy: { createdAt: "asc" },
        });

        // Look up the shift times and the requester names. The shift question
        // is filtered by teamId, so one team can never pull in another team's shift.
        const shifts = await prisma.shift.findMany({
            where: { teamId: req.teamId!, id: { in: rows.map((r) => r.shiftId) } },
            select: { id: true, startsAt: true, endsAt: true },
        });
        const people = await prisma.user.findMany({
            where: { id: { in: rows.map((r) => r.requestedBy) } },
            select: { id: true, name: true },
        });

        const swaps = rows.map((r) => {
            const shift = shifts.find((s) => s.id === r.shiftId);
            const person = people.find((p) => p.id === r.requestedBy);
            return {
                ...r,
                requesterName: person?.name ?? "Unknown",
                shiftStartsAt: shift?.startsAt ?? null,
                shiftEndsAt: shift?.endsAt ?? null,
            };
        });
        res.json({ swaps });
    }
);

// 3. DECIDE a request: only OWNER and MANAGER
router.patch(
    "/swap-requests/:swapId",
    requireTeamRole("OWNER", "MANAGER"),
    async (req: TeamRequest, res: Response) => {
        const parsed = decideSwapSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ error: "Invalid details" });
        }
        const { decision, assignTo } = parsed.data;

        // The query includes teamId, so one team can never touch another team's request
        const swap = await prisma.swapRequest.findFirst({
            where: { id: String(req.params.swapId), teamId: req.teamId! },
        });
        if (!swap) {
            return res.status(404).json({ error: "Request not found" });
        }

        // The new person must belong to THIS team
        if (decision === "APPROVED" && assignTo) {
            const member = await prisma.membership.findUnique({
                where: { userId_teamId: { userId: assignTo, teamId: req.teamId! } },
            });
            if (!member) {
                return res.status(400).json({ error: "Assignee is not in this team" });
            }
        }

        // Both changes happen together, or neither happens
        const done = await prisma.$transaction(async (tx) => {
            // Only works if the request is STILL pending
            const updated = await tx.swapRequest.updateMany({
                where: { id: swap.id, teamId: req.teamId!, status: "PENDING" },
                data: { status: decision, decidedBy: req.userId!, decidedAt: new Date() },
            });
            if (updated.count === 0) {
                return false;
            }
            if (decision === "APPROVED") {
                await tx.shift.updateMany({
                    where: { id: swap.shiftId, teamId: req.teamId! },
                    data: { assignedTo: assignTo ?? null },
                });
            }
            return true;
        });

        if (!done) {
            return res.status(409).json({ error: "Already decided" });
        }
        if (decision === "APPROVED") {
            await invalidate(cacheKeys.shifts(req.teamId!));
        }
        // Tell the person who asked, unless they decided it themselves
        try {
            if (swap.requestedBy !== req.userId) {
                await queueNotification({
                    userId: swap.requestedBy,
                    type: "SWAP",
                    title: "Swap request answered",
                    body:
                        decision === "APPROVED"
                            ? "Your swap request was approved."
                            : "Your swap request was rejected.",
                    data: { screen: "shift", id: swap.shiftId },
                });
            }
            // If the shift went to someone else, tell that person too
            if (
                decision === "APPROVED" &&
                assignTo &&
                assignTo !== swap.requestedBy &&
                assignTo !== req.userId
            ) {
                await queueNotification({
                    userId: assignTo,
                    type: "SHIFT_CHANGE",
                    title: "New shift",
                    body: "You have been given a new shift.",
                    data: { screen: "shift", id: swap.shiftId },
                });
            }
        } catch (err) {
            // The decision is already saved. A queue problem must not break it.
            console.error("could not queue swap notifications:", err);
        }
        res.json({ decided: decision });
    }
);

export default router;
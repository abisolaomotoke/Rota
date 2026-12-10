import { Router } from "express";
import type { Response } from "express";
import { prisma } from "../lib/db.js";
import { requireAuth } from "../middleware/auth.js";
import { requireTeamRole } from "../middleware/teamRole.js";
import type { TeamRequest } from "../middleware/teamRole.js";
import { createShiftSchema } from "../schemas/shift.js";
import { cached, invalidate, cacheKeys } from "../lib/cache.js";
// mergeParams lets this file read :teamId from the address
const router = Router({ mergeParams: true });

// Every route here needs a signed-in user
router.use(requireAuth);

// LIST shifts: any member of the team can see them
router.get(
    "/",
    requireTeamRole("OWNER", "MANAGER", "STAFF"),
    async (req: TeamRequest, res: Response) => {
        const shifts = await cached(cacheKeys.shifts(req.teamId!), 60, () =>
            prisma.shift.findMany({
                where: { teamId: req.teamId! },
                orderBy: { startsAt: "asc" },
            })
        );
        res.json({ shifts });
    }
);

// CREATE a shift: only OWNER and MANAGER
router.post(
    "/",
    requireTeamRole("OWNER", "MANAGER"),
    async (req: TeamRequest, res: Response) => {
        const parsed = createShiftSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ error: "Invalid details" });
        }
        const { startsAt, endsAt, assignedTo } = parsed.data;

        // The person must belong to THIS team
        if (assignedTo) {
            const member = await prisma.membership.findUnique({
                where: { userId_teamId: { userId: assignedTo, teamId: req.teamId! } },
            });
            if (!member) {
                return res.status(400).json({ error: "Assignee is not in this team" });
            }
        }

        const shift = await prisma.shift.create({
            data: {
                teamId: req.teamId!,
                startsAt,
                endsAt,
                assignedTo: assignedTo ?? null,
                createdById: req.userId!,
            },
        });
        await invalidate(cacheKeys.shifts(req.teamId!));
        res.status(201).json({ shift });
    }
);

// DELETE a shift: only OWNER and MANAGER
router.delete(
    "/:shiftId",
    requireTeamRole("OWNER", "MANAGER"),
    async (req: TeamRequest, res: Response) => {
        // The query includes teamId, so you can never delete another team's shift
        const result = await prisma.shift.deleteMany({
            where: { id: String(req.params.shiftId), teamId: req.teamId! },
        });
        if (result.count === 0) {
            return res.status(404).json({ error: "Shift not found" });
        }
        await invalidate(cacheKeys.shifts(req.teamId!));
        res.json({ deleted: true });
    }
);

export default router;
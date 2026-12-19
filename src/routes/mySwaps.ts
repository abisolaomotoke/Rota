import { Router } from "express";
import type { Response } from "express";
import { prisma } from "../lib/db.js";
import { requireAuth } from "../middleware/auth.js";
import { requireTeamRole, type TeamRequest } from "../middleware/teamRole.js";

// mergeParams lets this file read :teamId from the address
const router = Router({ mergeParams: true });

// MY OWN open swap requests. Any member can ask, but only about THEIR requests.
router.get(
    "/swap-requests/mine",
    requireAuth,
    requireTeamRole("OWNER", "MANAGER", "STAFF"),
    async (req: TeamRequest, res: Response) => {
        const swaps = await prisma.swapRequest.findMany({
            where: {
                teamId: req.teamId!,
                requestedBy: req.userId!,
                status: "PENDING",
            },
            select: { id: true, shiftId: true, createdAt: true },
            orderBy: { createdAt: "asc" },
        });
        res.json({ swaps });
    }
);

export default router;
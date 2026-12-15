import { Router } from "express";
import type { Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { dbForUser } from "../lib/dbRouter.js";
import { requireAuth } from "../middleware/auth.js";
import { requireTeamRole, type TeamRequest } from "../middleware/teamRole.js";

// mergeParams lets this file read :teamId from the address
const router = Router({ mergeParams: true });

router.use(requireAuth);

const feedQuery = z.object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().max(200).optional(),
});

// The cursor is the time and id of the LAST item the user saw, packed as text
function encodeCursor(createdAt: Date, id: string) {
    return Buffer.from(`${createdAt.toISOString()}|${id}`).toString("base64url");
}

function decodeCursor(cursor: string) {
    try {
        const [iso, id] = Buffer.from(cursor, "base64url").toString().split("|");
        const createdAt = new Date(iso ?? "");
        if (!id || Number.isNaN(createdAt.getTime())) {
            return null;
        }
        return { createdAt, id };
    } catch {
        return null;
    }
}

// The activity feed: any member of the team can read it
router.get(
    "/teams/:teamId/feed",
    requireTeamRole("OWNER", "MANAGER", "STAFF"),
    async (req: TeamRequest, res: Response) => {
        const parsed = feedQuery.safeParse(req.query);
        if (!parsed.success) {
            return res.status(400).json({ error: "Invalid details" });
        }
        const { limit, cursor } = parsed.data;

        let after: { createdAt: Date; id: string } | null = null;
        if (cursor) {
            after = decodeCursor(cursor);
            if (!after) {
                return res.status(400).json({ error: "Invalid cursor" });
            }
        }

        // Items OLDER than the cursor. The id breaks ties between equal times.
        const db = await dbForUser(req.userId);
        const rows = await db.activityEvent.findMany({
            where: {
                teamId: req.teamId!,
                ...(after
                    ? {
                        OR: [
                            { createdAt: { lt: after.createdAt } },
                            { createdAt: after.createdAt, id: { lt: after.id } },
                        ],
                    }
                    : {}),
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: limit + 1, // one extra, to know if there is a next page
        });

        const hasMore = rows.length > limit;
        const items = hasMore ? rows.slice(0, limit) : rows;
        const last = items[items.length - 1];

        res.json({
            items,
            nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
        });
    }
);

export default router;
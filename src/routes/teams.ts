import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { requireAuth, type AuthedRequest } from "../middleware/auth.js";

const router = Router();

const createTeamSchema = z.object({
    name: z.string().trim().min(1).max(100),
});

// Create a team. The person who creates it becomes the OWNER.
router.post("/", requireAuth, async (req: AuthedRequest, res) => {
    const parsed = createTeamSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Invalid details" });
    }
    if (!req.userId) {
        return res.status(401).json({ error: "Not signed in" });
    }
    const userId = req.userId;

    const team = await prisma.$transaction(async (tx) => {
        const created = await tx.team.create({
            data: { name: parsed.data.name },
        });
        await tx.membership.create({
            data: { userId, teamId: created.id, role: "OWNER" },
        });
        return created;
    });

    res.status(201).json({ team });
});

export default router;
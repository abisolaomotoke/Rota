import { Router } from "express";
import type { Response } from "express";
import crypto from "node:crypto";
import { prisma } from "../lib/db.js";
import { requireAuth, type AuthedRequest } from "../middleware/auth.js";
import { requireTeamRole, type TeamRequest } from "../middleware/teamRole.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { createInviteSchema, acceptInviteSchema } from "../schemas/invite.js";

const router = Router();
const INVITE_DAYS = 7;

// We store only a scrambled copy (hash) of each invite token.
function hash(token: string) {
    return crypto.createHash("sha256").update(token).digest("hex");
}

// 1. CREATE an invite: only the OWNER
router.post(
    "/teams/:teamId/invites",
    requireAuth,
    rateLimit("invite", 10, 60),
    requireTeamRole("OWNER"),
    async (req: TeamRequest, res: Response) => {
        const parsed = createInviteSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ error: "Invalid details" });
        }
        const { email, role } = parsed.data;

        // Stop if this person is already in the team
        const existingUser = await prisma.user.findUnique({ where: { email } });
        if (existingUser) {
            const member = await prisma.membership.findUnique({
                where: { userId_teamId: { userId: existingUser.id, teamId: req.teamId! } },
            });
            if (member) {
                return res.status(409).json({ error: "Already a member" });
            }
        }
        // Seat limit: members plus open invites must stay within the paid seats
        const subscription = await prisma.subscription.findUnique({
            where: { teamId: req.teamId! },
        });
        const allowedSeats =
            subscription && subscription.status !== "CANCELLED" ? subscription.seats : 5;
        const members = await prisma.membership.count({
            where: { teamId: req.teamId! },
        });
        const openInvites = await prisma.invite.count({
            where: { teamId: req.teamId!, usedAt: null, expiresAt: { gt: new Date() } },
        });
        if (members + openInvites >= allowedSeats) {
            return res
                .status(403)
                .json({ error: "No seats left. Upgrade your plan or add seats." });
        }
        const token = crypto.randomBytes(32).toString("hex");
        const invite = await prisma.invite.create({
            data: {
                teamId: req.teamId!,
                email,
                role,
                tokenHash: hash(token),
                expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000),
            },
        });

        // The token is shown only now. Later it will be sent by email from a background job.
        res.status(201).json({
            invite: {
                id: invite.id,
                email: invite.email,
                role: invite.role,
                expiresAt: invite.expiresAt,
            },
            token,
        });
    }
);

// 2. ACCEPT an invite: the signed-in person whose email was invited
router.post(
    "/invites/accept",
    requireAuth,
    rateLimit("invite-accept", 10, 60),
    async (req: AuthedRequest, res: Response) => {
        const parsed = acceptInviteSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({ error: "Invalid details" });
        }

        const invite = await prisma.invite.findUnique({
            where: { tokenHash: hash(parsed.data.token) },
        });
        const user = await prisma.user.findUnique({ where: { id: req.userId! } });

        // One answer for every problem, so nobody can learn why it failed
        if (
            !invite ||
            !user ||
            invite.usedAt ||
            invite.expiresAt < new Date() ||
            user.email !== invite.email
        ) {
            return res.status(404).json({ error: "Invite not valid" });
        }

        try {
            // Mark the invite as used AND add the member, together or not at all
            const joined = await prisma.$transaction(async (tx) => {
                const marked = await tx.invite.updateMany({
                    where: { id: invite.id, usedAt: null },
                    data: { usedAt: new Date() },
                });
                if (marked.count === 0) {
                    return false;
                }
                await tx.membership.create({
                    data: { userId: user.id, teamId: invite.teamId, role: invite.role },
                });
                return true;
            });

            if (!joined) {
                return res.status(404).json({ error: "Invite not valid" });
            }
            res.json({ joined: true, teamId: invite.teamId, role: invite.role });
        } catch (e) {
            // P2002: this person is already in the team
            if ((e as { code?: string }).code === "P2002") {
                return res.status(409).json({ error: "Already a member" });
            }
            throw e;
        }
    }
);

export default router;
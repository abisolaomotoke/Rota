import { Router } from "express";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { rateLimit } from "../middleware/rateLimit.js";

const router = Router();
const RESET_MINUTES = 60;

// We store only a scrambled copy (hash) of each reset token.
function hash(token: string) {
    return crypto.createHash("sha256").update(token).digest("hex");
}

const forgotSchema = z.object({
    email: z.string().trim().toLowerCase().email(),
});

const resetSchema = z.object({
    token: z.string().min(1).max(200),
    password: z.string().min(8).max(72),
});

// 1. ASK for a reset. The answer is the SAME whether the email exists or not,
//    so nobody can learn which emails have accounts.
router.post("/forgot-password", rateLimit("forgot", 3, 60), async (req, res) => {
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Invalid details" });
    }

    const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });

    if (user) {
        // Only the newest token works: cancel any older unused ones
        await prisma.passwordResetToken.updateMany({
            where: { userId: user.id, usedAt: null },
            data: { usedAt: new Date() },
        });

        const token = crypto.randomBytes(32).toString("hex");
        await prisma.passwordResetToken.create({
            data: {
                userId: user.id,
                tokenHash: hash(token),
                expiresAt: new Date(Date.now() + RESET_MINUTES * 60 * 1000),
            },
        });

        // There is no email service yet. On a developer laptop we print the token
        // in the server terminal. This line must never run in production.
        if (process.env.NODE_ENV !== "production") {
            console.log(`[dev only] password reset token for ${user.email}: ${token}`);
        }
    }

    res.json({ message: "If that email has an account, a reset link was sent." });
});

// 2. RESET the password with the token. The token works once.
router.post("/reset-password", rateLimit("reset", 5, 60), async (req, res) => {
    const parsed = resetSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Invalid details" });
    }
    const { token, password } = parsed.data;

    const row = await prisma.passwordResetToken.findUnique({
        where: { tokenHash: hash(token) },
    });

    // One answer for every problem, so nobody can learn why it failed
    if (!row || row.usedAt || row.expiresAt < new Date()) {
        return res.status(400).json({ error: "Reset link is not valid" });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    // All three changes happen together, or none of them happen
    const done = await prisma.$transaction(async (tx) => {
        // Mark the token as used, but only if it is STILL unused
        const marked = await tx.passwordResetToken.updateMany({
            where: { id: row.id, usedAt: null },
            data: { usedAt: new Date() },
        });
        if (marked.count === 0) {
            return false;
        }

        await tx.user.update({
            where: { id: row.userId },
            data: { passwordHash },
        });

        // Log the person out everywhere: cancel every refresh token
        await tx.refreshToken.updateMany({
            where: { userId: row.userId, revokedAt: null },
            data: { revokedAt: new Date() },
        });
        return true;
    });

    if (!done) {
        return res.status(400).json({ error: "Reset link is not valid" });
    }
    res.json({ reset: true });
});

export default router;
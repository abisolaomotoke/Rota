import { Router } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { startSession } from "../services/tokens.js";

const router = Router();
const LINK_MINUTES = 15;

// We store only a scrambled copy (hash) of each magic link token.
function hash(token: string) {
    return crypto.createHash("sha256").update(token).digest("hex");
}

const requestSchema = z.object({
    email: z.string().trim().toLowerCase().email(),
});

const verifySchema = z.object({
    token: z.string().min(1).max(200),
});

// 1. ASK for a magic link. The answer is the SAME whether the email exists or not,
//    so nobody can learn which emails have accounts.
router.post("/magic-link", rateLimit("magic", 3, 60), async (req, res) => {
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Invalid details" });
    }

    const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });

    if (user) {
        // Only the newest link works: cancel any older unused ones
        await prisma.magicLinkToken.updateMany({
            where: { userId: user.id, usedAt: null },
            data: { usedAt: new Date() },
        });

        const token = crypto.randomBytes(32).toString("hex");
        await prisma.magicLinkToken.create({
            data: {
                userId: user.id,
                tokenHash: hash(token),
                expiresAt: new Date(Date.now() + LINK_MINUTES * 60 * 1000),
            },
        });

        // There is no email service yet. On a developer laptop we print the token
        // in the server terminal. This line must never run in production.
        if (process.env.NODE_ENV !== "production") {
            console.log(`[dev only] magic link token for ${user.email}: ${token}`);
        }
    }

    res.json({ message: "If that email has an account, a sign-in link was sent." });
});

// 2. SIGN IN with the token. The token works once.
router.post("/magic-link/verify", rateLimit("magic-verify", 10, 60), async (req, res) => {
    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Invalid details" });
    }

    const row = await prisma.magicLinkToken.findUnique({
        where: { tokenHash: hash(parsed.data.token) },
    });

    // One answer for every problem, so nobody can learn why it failed
    if (!row || row.usedAt || row.expiresAt < new Date()) {
        return res.status(401).json({ error: "Sign-in link is not valid" });
    }

    // Mark the token as used, but only if it is STILL unused
    const marked = await prisma.magicLinkToken.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: new Date() },
    });
    if (marked.count === 0) {
        return res.status(401).json({ error: "Sign-in link is not valid" });
    }

    const user = await prisma.user.findUnique({ where: { id: row.userId } });
    if (!user) {
        return res.status(401).json({ error: "Sign-in link is not valid" });
    }

    // Start a session: a 15-minute access key and a refresh key
    const { accessToken, refreshToken } = await startSession(user.id);

    res.json({
        token: accessToken,
        refreshToken,
        user: { id: user.id, name: user.name, email: user.email },
    });
});

export default router;
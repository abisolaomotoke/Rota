import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { signupSchema, loginSchema } from "../schemas/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { requireAuth, type AuthedRequest } from "../middleware/auth.js";
import {
    startSession,
    rotateRefreshToken,
    revokeAllForUser,
} from "../services/tokens.js";

const router = Router();

const refreshSchema = z.object({
    refreshToken: z.string().min(1).max(200),
});

router.post("/signup", rateLimit("signup", 10, 60), async (req, res) => {
    // 1. Check the request with the Zod rules
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Invalid details" });
    }
    const { name, email, password } = parsed.data;

    // 2. Stop if this email already has an account
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
        return res.status(409).json({ error: "Email already in use" });
    }

    // 3. Scramble the password, then save the user
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.user.create({
        data: { name, email, passwordHash },
    });

    // 4. Start a session: a 15-minute access key and a refresh key
    const { accessToken, refreshToken } = await startSession(user.id);

    res.status(201).json({
        token: accessToken,
        refreshToken,
        user: { id: user.id, name: user.name, email: user.email },
    });
});

router.post("/login", rateLimit("login", 5, 60), async (req, res) => {
    // 1. Check the request with the Zod rules
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Invalid details" });
    }
    const { email, password } = parsed.data;

    // 2. Find the user by email
    const user = await prisma.user.findUnique({ where: { email } });

    // 3. Compare the password with the saved hash
    const passwordOk = user
        ? await bcrypt.compare(password, user.passwordHash)
        : false;

    // 4. Same error for both cases, so nobody can guess which emails exist
    if (!user || !passwordOk) {
        return res.status(401).json({ error: "Wrong email or password" });
    }

    // 5. Start a session: a 15-minute access key and a refresh key
    const { accessToken, refreshToken } = await startSession(user.id);

    res.json({
        token: accessToken,
        refreshToken,
        user: { id: user.id, name: user.name, email: user.email },
    });
});

// Swap a refresh key for a new pair. An old key cannot be used again.
router.post("/refresh", rateLimit("refresh", 20, 60), async (req, res) => {
    const parsed = refreshSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Invalid details" });
    }

    const result = await rotateRefreshToken(parsed.data.refreshToken);
    if (!result) {
        return res.status(401).json({ error: "Please log in again" });
    }

    res.json({
        token: result.accessToken,
        refreshToken: result.refreshToken,
    });
});

// Log out of ALL devices: cancel every refresh key of this user
router.post("/logout-all", requireAuth, async (req: AuthedRequest, res) => {
    await revokeAllForUser(req.userId!);
    res.json({ loggedOut: true });
});

export default router;
import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/db.js";
import { signupSchema, loginSchema } from "../schemas/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";

const router = Router();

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

    // 4. Make a key (token) that lasts 15 minutes
    const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET!, {
        expiresIn: "15m",
    });

    res.status(201).json({
        token,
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

    // 5. Make a key (token) that lasts 15 minutes
    const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET!, {
        expiresIn: "15m",
    });

    res.json({
        token,
        user: { id: user.id, name: user.name, email: user.email },
    });
});

export default router;
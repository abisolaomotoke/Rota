import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/db.js";
import { signupSchema } from "../schemas/auth.js";

const router = Router();

router.post("/signup", async (req, res) => {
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

export default router;
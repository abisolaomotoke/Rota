import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

export interface AuthedRequest extends Request {
    userId?: string;
}

export function requireAuth(
    req: AuthedRequest,
    res: Response,
    next: NextFunction
) {
    // 1. Read the header that looks like: Bearer <token>
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Not signed in" });
    }
    const token = header.slice(7);

    // 2. Check the token with the secret
    try {
        const payload = jwt.verify(token, process.env.JWT_SECRET!) as {
            userId: string;
        };
        req.userId = payload.userId;
        next();
    } catch {
        return res.status(401).json({ error: "Token is not valid or expired" });
    }
}
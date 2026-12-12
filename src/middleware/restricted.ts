import type { Response, NextFunction } from "express";
import { prisma } from "../lib/db.js";
import { requireAuth, type AuthedRequest } from "./auth.js";

// Blocks WRITES (not reads) for a team whose subscription is RESTRICTED.
// It must run AFTER requireAuth, so req.userId is known.
export async function blockWritesWhenRestricted(
    req: AuthedRequest,
    res: Response,
    next: NextFunction
) {
    // Reading is always allowed
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
        return next();
    }

    try {
        const teamId = String(req.params.teamId);

        // Not a member? Do not reveal anything. The route's own guard answers 404.
        const member = await prisma.membership.findUnique({
            where: { userId_teamId: { userId: req.userId!, teamId } },
        });
        if (!member) {
            return next();
        }

        const sub = await prisma.subscription.findUnique({ where: { teamId } });
        if (sub?.status === "RESTRICTED") {
            return res
                .status(402)
                .json({ error: "Your subscription is restricted. Renew to make changes." });
        }
        next();
    } catch (err) {
        next(err);
    }
}

// Use this in index.ts: login check first, then the restricted check
export const restrictedGuard = [requireAuth, blockWritesWhenRestricted];
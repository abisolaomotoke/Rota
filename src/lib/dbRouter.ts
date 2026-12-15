import type { Request, Response, NextFunction } from "express";
import { prisma } from "./db.js";
import { prismaRead } from "./readDb.js";
import { redis } from "./redis.js";
import type { AuthedRequest } from "../middleware/auth.js";

// READ YOUR OWN WRITES: for this many seconds after a person writes,
// that person's reads go to the primary, so they never see old data.
const WINDOW_SECONDS = 5;
const noteKey = (userId: string) => `ryw:${userId}`;

// Note that this person just wrote something
export async function markWrite(userId: string) {
    try {
        await redis.set(noteKey(userId), "1", "EX", WINDOW_SECONDS);
    } catch (err) {
        console.error("could not note a write:", err);
    }
}

// Which database should this person READ from?
export async function dbForUser(userId?: string) {
    if (!userId) {
        return prismaRead;
    }
    try {
        const recentlyWrote = await redis.exists(noteKey(userId));
        if (recentlyWrote) {
            return prisma; // the primary
        }
    } catch {
        return prisma; // not sure? use the primary, the safe choice
    }
    return prismaRead;
}

// Put this in index.ts. After every successful write by a signed-in person,
// it notes the write, so their next reads go to the primary.
export function trackWrites(req: Request, res: Response, next: NextFunction) {
    res.on("finish", () => {
        const userId = (req as AuthedRequest).userId;
        const isWrite = !["GET", "HEAD", "OPTIONS"].includes(req.method);
        if (userId && isWrite && res.statusCode < 400) {
            void markWrite(userId);
        }
    });
    next();
}
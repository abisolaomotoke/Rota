import type { Request, Response, NextFunction } from "express";
import { redis } from "../lib/redis.js";

// Use it like: rateLimit("login", 5, 60)
// That means: at most 5 requests per 60 seconds, per IP address.
export function rateLimit(name: string, max: number, windowSeconds: number) {
    return async (req: Request, res: Response, next: NextFunction) => {
        const key = `rl:${name}:${req.ip}`;

        try {
            // Create the counter with an expiry, only if it does not exist yet
            await redis.set(key, 0, "EX", windowSeconds, "NX");
            const count = await redis.incr(key);

            if (count > max) {
                const wait = await redis.ttl(key);
                res.setHeader("Retry-After", String(wait > 0 ? wait : windowSeconds));
                return res.status(429).json({ error: "Too many requests. Try again later." });
            }
        } catch (e) {
            // If Redis is down, we let the request through and write a log line.
            console.error("rate limit check failed", e);
        }

        next();
    };
}
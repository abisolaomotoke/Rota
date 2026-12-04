import "dotenv/config";
import { Redis } from "ioredis";

if (!process.env.REDIS_URL) {
    throw new Error("REDIS_URL is missing in .env");
}

// One shared connection to Redis for the whole server
export const redis = new Redis(process.env.REDIS_URL);
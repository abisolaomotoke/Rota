import { redis } from "./redis.js";

// CACHE-ASIDE: look in Redis first. If it is not there, ask the database
// and save the answer in Redis for ttlSeconds.
// Never use this for subscriptions, payment status, credit balances
// or webhook records. Those must always be fresh.
export async function cached<T>(
    key: string,
    ttlSeconds: number,
    load: () => Promise<T>
): Promise<T> {
    // Test switch: CACHE_ENABLED=false turns the cache off (for load tests only)
    if (process.env.CACHE_ENABLED === "false") {
        return load();
    }
    try {
        const hit = await redis.get(key);
        if (hit) {
            return JSON.parse(hit) as T;
        }
    } catch (e) {
        // If Redis is down, we still answer from the database.
        console.error("cache read failed", e);
    }

    const fresh = await load();

    try {
        await redis.set(key, JSON.stringify(fresh), "EX", ttlSeconds);
    } catch (e) {
        console.error("cache write failed", e);
    }
    return fresh;
}

// INVALIDATION: delete cached items when the data changes
export async function invalidate(...keys: string[]) {
    try {
        if (keys.length > 0) {
            await redis.del(...keys);
        }
    } catch (e) {
        console.error("cache delete failed", e);
    }
}

// One place for all cache key names
export const cacheKeys = {
    shifts: (teamId: string) => `cache:shifts:${teamId}`,
    roster: (teamId: string) => `cache:roster:${teamId}`,
};
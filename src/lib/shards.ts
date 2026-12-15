import "dotenv/config";
import crypto from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../generated/prisma/client.js";

// SHARDING SIMULATION. The shard key is the team id.
// Every row of one team lives in exactly one shard, so one team's feed
// can be read from a single database.
const urls = [process.env.SHARD_A_URL, process.env.SHARD_B_URL];
if (urls.some((u) => !u)) {
    throw new Error("SHARD_A_URL and SHARD_B_URL are required in .env");
}

export const SHARD_COUNT = 2;

// One client (and one small pool of connections) per shard
const shards = urls.map(
    (url) =>
        new PrismaClient({
            adapter: new PrismaPg({
                connectionString: url,
                max: Number(process.env.DB_SHARD_POOL_MAX) || 5,
            }),
        })
);

// A hash of the team id decides the shard. The same team id always gives
// the same answer, and different teams spread out roughly evenly.
export function shardIndexFor(teamId: string): number {
    const digest = crypto.createHash("sha256").update(teamId).digest();
    return digest.readUInt32BE(0) % SHARD_COUNT;
}

// The shard for ONE team. Use this for everything that has a team id.
export function shardFor(teamId: string) {
    return shards[shardIndexFor(teamId)]!;
}

// All shards. A question that has no team id has to ask every shard.
// This is the expensive part of sharding.
export function allShards() {
    return shards;
}

export async function closeShards() {
    await Promise.all(shards.map((s) => s.$disconnect()));
}
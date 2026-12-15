import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../generated/prisma/client.js";

// The READ connection. In production this points at a read replica.
// On a laptop there is no replica, so it falls back to the main database.
const readUrl = process.env.REPLICA_DATABASE_URL || process.env.DATABASE_URL;

// True only when a separate replica is really configured
export const usingReplica = Boolean(process.env.REPLICA_DATABASE_URL);

// It has its own pool of connections, so heavy reads cannot use up
// the connections that writes need.
const adapter = new PrismaPg({
    connectionString: readUrl,
    max: Number(process.env.DB_READ_POOL_MAX) || 10,
});

export const prismaRead = new PrismaClient({ adapter });
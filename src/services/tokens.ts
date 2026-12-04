import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/db.js";

const REFRESH_DAYS = 30;

// We store only a scrambled copy (hash) of each refresh key.
function hash(token: string) {
    return crypto.createHash("sha256").update(token).digest("hex");
}

// Short access key: 15 minutes
export function makeAccessToken(userId: string) {
    return jwt.sign({ userId }, process.env.JWT_SECRET!, { expiresIn: "15m" });
}

// Long refresh key: a random string, saved as a hash
async function makeRefreshToken(userId: string, familyId: string) {
    const token = crypto.randomBytes(32).toString("hex");
    await prisma.refreshToken.create({
        data: {
            userId,
            familyId,
            tokenHash: hash(token),
            expiresAt: new Date(Date.now() + REFRESH_DAYS * 24 * 60 * 60 * 1000),
        },
    });
    return token;
}

// Called at login or sign-up: starts a new family of keys
export async function startSession(userId: string) {
    const familyId = crypto.randomUUID();
    return {
        accessToken: makeAccessToken(userId),
        refreshToken: await makeRefreshToken(userId, familyId),
    };
}

// Swap a refresh key for a new pair. Returns null if the key is not allowed.
export async function rotateRefreshToken(oldToken: string) {
    const row = await prisma.refreshToken.findUnique({
        where: { tokenHash: hash(oldToken) },
    });
    if (!row) return null;
    if (row.revokedAt || row.expiresAt < new Date()) return null;

    // Mark it as used, but only if it is STILL unused.
    const marked = await prisma.refreshToken.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: new Date() },
    });

    if (marked.count === 0) {
        // This key was already used. That is the warning sign of a stolen key,
        // so we shut down the whole family of keys.
        await prisma.refreshToken.updateMany({
            where: { familyId: row.familyId, revokedAt: null },
            data: { revokedAt: new Date() },
        });
        return null;
    }

    return {
        userId: row.userId,
        accessToken: makeAccessToken(row.userId),
        refreshToken: await makeRefreshToken(row.userId, row.familyId),
    };
}

// Log out of ALL devices: cancel every refresh key of this user
export async function revokeAllForUser(userId: string) {
    await prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
    });
}
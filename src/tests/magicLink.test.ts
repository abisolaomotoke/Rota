import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { prisma } from "../lib/db.js";
import { redis } from "../lib/redis.js";

const BASE = "http://localhost:3000";
const unique = Date.now();

async function api(path: string, method: string, body?: unknown, token?: string) {
    const res = await fetch(BASE + path, {
        method,
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data: any = await res.json().catch(() => ({}));
    return { status: res.status, data };
}

const emailOf = (name: string) => `${name}-${unique}@test.com`;

async function signup(name: string) {
    const { data } = await api("/auth/signup", "POST", {
        name,
        email: emailOf(name),
        password: "password123",
    });
    return { userId: data.user.id as string };
}

const sha = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

// Make a magic link token straight in the database, with a known value
async function makeToken(userId: string, minutes = 15) {
    const token = crypto.randomBytes(16).toString("hex");
    await prisma.magicLinkToken.create({
        data: {
            userId,
            tokenHash: sha(token),
            expiresAt: new Date(Date.now() + minutes * 60 * 1000),
        },
    });
    return token;
}

const users: Record<string, { userId: string }> = {};

// The limits are small. Clear them between tests so they do not block each other.
beforeEach(async () => {
    for (const pattern of ["rl:magic:*", "rl:magic-verify:*", "rl:refresh:*"]) {
        const keys = await redis.keys(pattern);
        if (keys.length > 0) {
            await redis.del(...keys);
        }
    }
});

before(async () => {
    for (const name of ["mla", "mlb", "mlc", "mld", "mle"]) {
        users[name] = await signup(name);
    }
});

test("asking for a link gives the same answer for a real email and an unknown one", async () => {
    const real = await api("/auth/magic-link", "POST", { email: emailOf("mla") });
    const unknown = await api("/auth/magic-link", "POST", {
        email: `nobody-${unique}@test.com`,
    });
    assert.equal(real.status, 200);
    assert.equal(unknown.status, 200);
    assert.deepEqual(real.data, unknown.data);

    const rows = await prisma.magicLinkToken.count({ where: { userId: users.mla!.userId } });
    assert.equal(rows, 1);
});

test("asking twice leaves only one usable token", async () => {
    await api("/auth/magic-link", "POST", { email: emailOf("mla") });
    const usable = await prisma.magicLinkToken.count({
        where: { userId: users.mla!.userId, usedAt: null },
    });
    assert.equal(usable, 1);
});

test("a valid token signs you in and gives both keys and the right user", async () => {
    const token = await makeToken(users.mlb!.userId);
    const res = await api("/auth/magic-link/verify", "POST", { token });
    assert.equal(res.status, 200);
    assert.ok(res.data.token);
    assert.ok(res.data.refreshToken);
    assert.equal(res.data.user.id, users.mlb!.userId);
    assert.equal(res.data.user.email, emailOf("mlb"));
});

test("the access key from a magic link really works", async () => {
    const token = await makeToken(users.mlc!.userId);
    const res = await api("/auth/magic-link/verify", "POST", { token });
    const me = await api("/me", "GET", undefined, res.data.token);
    assert.equal(me.status, 200);
    assert.equal(me.data.userId, users.mlc!.userId);
});

test("a token works only once", async () => {
    const token = await makeToken(users.mld!.userId);
    const first = await api("/auth/magic-link/verify", "POST", { token });
    assert.equal(first.status, 200);

    const second = await api("/auth/magic-link/verify", "POST", { token });
    assert.equal(second.status, 401);
});

test("an expired token is refused (401)", async () => {
    const token = await makeToken(users.mle!.userId, -5);
    const res = await api("/auth/magic-link/verify", "POST", { token });
    assert.equal(res.status, 401);
});

test("a wrong token is refused (401)", async () => {
    const res = await api("/auth/magic-link/verify", "POST", {
        token: "this-is-not-a-real-token",
    });
    assert.equal(res.status, 401);
});

test("the refresh key from a magic link works once", async () => {
    const token = await makeToken(users.mlb!.userId);
    const res = await api("/auth/magic-link/verify", "POST", { token });
    const refreshToken = res.data.refreshToken as string;

    const first = await api("/auth/refresh", "POST", { refreshToken });
    assert.equal(first.status, 200);

    const again = await api("/auth/refresh", "POST", { refreshToken });
    assert.equal(again.status, 401);
});

after(async () => {
    await redis.quit();
    await prisma.$disconnect();
});
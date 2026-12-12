import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { prisma } from "../lib/db.js";
import { redis } from "../lib/redis.js";

const BASE = "http://localhost:3000";
const unique = Date.now();

async function api(path: string, method: string, body?: unknown) {
    const res = await fetch(BASE + path, {
        method,
        headers: { "Content-Type": "application/json" },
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
        password: "oldpassword1",
    });
    return { userId: data.user.id as string, refreshToken: data.refreshToken as string };
}

const sha = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

// Make a reset token straight in the database, with a known value
async function makeToken(userId: string, minutes = 60) {
    const token = crypto.randomBytes(16).toString("hex");
    await prisma.passwordResetToken.create({
        data: {
            userId,
            tokenHash: sha(token),
            expiresAt: new Date(Date.now() + minutes * 60 * 1000),
        },
    });
    return token;
}

const users: Record<string, { userId: string; refreshToken: string }> = {};

// The limits are small. Clear them between tests so they do not block each other.
beforeEach(async () => {
    for (const pattern of ["rl:forgot:*", "rl:reset:*", "rl:login:*"]) {
        const keys = await redis.keys(pattern);
        if (keys.length > 0) {
            await redis.del(...keys);
        }
    }
});

before(async () => {
    for (const name of ["pwe", "pwa", "pwb", "pwc", "pwd", "pwf"]) {
        users[name] = await signup(name);
    }
});

test("forgot-password gives the same answer for a real email and an unknown one", async () => {
    const real = await api("/auth/forgot-password", "POST", { email: emailOf("pwe") });
    const unknown = await api("/auth/forgot-password", "POST", {
        email: `nobody-${unique}@test.com`,
    });
    assert.equal(real.status, 200);
    assert.equal(unknown.status, 200);
    assert.deepEqual(real.data, unknown.data);

    const rows = await prisma.passwordResetToken.count({
        where: { userId: users.pwe!.userId },
    });
    assert.equal(rows, 1);
});

test("asking twice leaves only one usable token", async () => {
    await api("/auth/forgot-password", "POST", { email: emailOf("pwe") });
    const usable = await prisma.passwordResetToken.count({
        where: { userId: users.pwe!.userId, usedAt: null },
    });
    assert.equal(usable, 1);
});

test("reset works, the new password logs in and the old one does not", async () => {
    const token = await makeToken(users.pwa!.userId);
    const res = await api("/auth/reset-password", "POST", {
        token,
        password: "newpassword1",
    });
    assert.equal(res.status, 200);

    const good = await api("/auth/login", "POST", {
        email: emailOf("pwa"),
        password: "newpassword1",
    });
    assert.equal(good.status, 200);

    const old = await api("/auth/login", "POST", {
        email: emailOf("pwa"),
        password: "oldpassword1",
    });
    assert.equal(old.status, 401);
});

test("a token works only once", async () => {
    const token = await makeToken(users.pwc!.userId);
    const first = await api("/auth/reset-password", "POST", {
        token,
        password: "newpassword1",
    });
    assert.equal(first.status, 200);

    const second = await api("/auth/reset-password", "POST", {
        token,
        password: "anotherpass1",
    });
    assert.equal(second.status, 400);
});

test("an expired token is refused (400)", async () => {
    const token = await makeToken(users.pwd!.userId, -5);
    const res = await api("/auth/reset-password", "POST", {
        token,
        password: "newpassword1",
    });
    assert.equal(res.status, 400);
});

test("a wrong token is refused (400)", async () => {
    const res = await api("/auth/reset-password", "POST", {
        token: "this-is-not-a-real-token",
        password: "newpassword1",
    });
    assert.equal(res.status, 400);
});

test("a too short password is refused and the token is not used up", async () => {
    const token = await makeToken(users.pwb!.userId);
    const short = await api("/auth/reset-password", "POST", {
        token,
        password: "short",
    });
    assert.equal(short.status, 400);

    const row = await prisma.passwordResetToken.findUniqueOrThrow({
        where: { tokenHash: sha(token) },
    });
    assert.equal(row.usedAt, null);

    // The token still works with a good password
    const ok = await api("/auth/reset-password", "POST", {
        token,
        password: "goodpassword1",
    });
    assert.equal(ok.status, 200);
});

test("a reset cancels the refresh keys, so the person is logged out everywhere", async () => {
    const token = await makeToken(users.pwf!.userId);
    const res = await api("/auth/reset-password", "POST", {
        token,
        password: "newpassword1",
    });
    assert.equal(res.status, 200);

    const refresh = await api("/auth/refresh", "POST", {
        refreshToken: users.pwf!.refreshToken,
    });
    assert.equal(refresh.status, 401);
});

after(async () => {
    await redis.quit();
    await prisma.$disconnect();
});
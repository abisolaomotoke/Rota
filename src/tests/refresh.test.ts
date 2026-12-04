import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../lib/db.js";

const BASE = "http://localhost:3000";
const unique = Date.now();

async function api(path: string, method: string, token?: string, body?: unknown) {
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

async function signup(name: string) {
    const r = await api("/auth/signup", "POST", undefined, {
        name,
        email: `${name}-${unique}@test.com`,
        password: "password123",
    });
    return r;
}

test("sign-up gives an access key and a refresh key", async () => {
    const r = await signup("refresh1");
    assert.equal(r.status, 201);
    assert.ok(r.data.token);
    assert.ok(r.data.refreshToken);
});

test("a refresh key works once, then the second use is refused (401)", async () => {
    const r = await signup("refresh2");
    const first = r.data.refreshToken as string;

    const used = await api("/auth/refresh", "POST", undefined, { refreshToken: first });
    assert.equal(used.status, 200);
    assert.ok(used.data.token);
    assert.ok(used.data.refreshToken);
    assert.notEqual(used.data.refreshToken, first);

    const again = await api("/auth/refresh", "POST", undefined, { refreshToken: first });
    assert.equal(again.status, 401);
});

test("reusing an old key shuts down the newer key too", async () => {
    const r = await signup("refresh3");
    const first = r.data.refreshToken as string;

    const second = await api("/auth/refresh", "POST", undefined, { refreshToken: first });
    const newer = second.data.refreshToken as string;

    // The thief tries the old key again
    await api("/auth/refresh", "POST", undefined, { refreshToken: first });

    // The newer key must now be dead as well
    const res = await api("/auth/refresh", "POST", undefined, { refreshToken: newer });
    assert.equal(res.status, 401);
});

test("log out of all devices cancels the refresh key", async () => {
    const r = await signup("refresh4");
    const out = await api("/auth/logout-all", "POST", r.data.token);
    assert.equal(out.status, 200);

    const res = await api("/auth/refresh", "POST", undefined, {
        refreshToken: r.data.refreshToken,
    });
    assert.equal(res.status, 401);
});

after(async () => {
    await prisma.$disconnect();
});
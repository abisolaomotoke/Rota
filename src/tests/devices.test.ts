import { test, before, after } from "node:test";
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
    const { data } = await api("/auth/signup", "POST", undefined, {
        name,
        email: `${name}-${unique}@test.com`,
        password: "password123",
    });
    return { token: data.token as string, userId: data.user.id as string };
}

const tokenText = (label: string) => `ExponentPushToken[${label}-${unique}]`;

let tokenA = "";
let userA = "";
let tokenB = "";
let userB = "";

before(async () => {
    const a = await signup("deviceusera");
    const b = await signup("deviceuserb");
    tokenA = a.token;
    userA = a.userId;
    tokenB = b.token;
    userB = b.userId;
});

test("a valid POST saves the device", async () => {
    const res = await api("/devices", "POST", tokenA, {
        deviceId: "phone-1",
        pushToken: tokenText("one"),
        platform: "android",
    });
    assert.equal(res.status, 201);
    assert.equal(res.data.deviceId, "phone-1");

    const row = await prisma.deviceToken.findFirst({
        where: { userId: userA, deviceId: "phone-1" },
    });
    assert.ok(row);
    assert.equal(row.pushToken, tokenText("one"));
});

test("posting the same device twice keeps one row and updates it", async () => {
    await api("/devices", "POST", tokenA, {
        deviceId: "phone-2",
        pushToken: tokenText("two-old"),
        platform: "android",
    });
    const second = await api("/devices", "POST", tokenA, {
        deviceId: "phone-2",
        pushToken: tokenText("two-new"),
        platform: "android",
    });
    assert.equal(second.status, 201);

    const rows = await prisma.deviceToken.findMany({
        where: { userId: userA, deviceId: "phone-2" },
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.pushToken, tokenText("two-new"));
});

test("a second user registering the same push token takes it over", async () => {
    const shared = tokenText("shared");

    await api("/devices", "POST", tokenA, {
        deviceId: "phone-3",
        pushToken: shared,
        platform: "android",
    });
    const res = await api("/devices", "POST", tokenB, {
        deviceId: "phone-3-b",
        pushToken: shared,
        platform: "android",
    });
    assert.equal(res.status, 201);

    const rows = await prisma.deviceToken.findMany({ where: { pushToken: shared } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.userId, userB);

    const aRows = await prisma.deviceToken.findMany({
        where: { userId: userA, deviceId: "phone-3" },
    });
    assert.equal(aRows.length, 0);
});

test("a bad token, bad platform, or extra field gets 400", async () => {
    const badToken = await api("/devices", "POST", tokenA, {
        deviceId: "phone-4",
        pushToken: "not-a-real-token",
        platform: "android",
    });
    assert.equal(badToken.status, 400);

    const badPlatform = await api("/devices", "POST", tokenA, {
        deviceId: "phone-4",
        pushToken: tokenText("four"),
        platform: "windows",
    });
    assert.equal(badPlatform.status, 400);

    const extra = await api("/devices", "POST", tokenA, {
        deviceId: "phone-4",
        pushToken: tokenText("four"),
        platform: "android",
        isAdmin: true,
    });
    assert.equal(extra.status, 400);
});

test("DELETE removes the device, and deleting twice still works", async () => {
    await api("/devices", "POST", tokenA, {
        deviceId: "phone-5",
        pushToken: tokenText("five"),
        platform: "ios",
    });

    const first = await api("/devices/phone-5", "DELETE", tokenA);
    assert.equal(first.status, 204);

    const gone = await prisma.deviceToken.findFirst({
        where: { userId: userA, deviceId: "phone-5" },
    });
    assert.equal(gone, null);

    const second = await api("/devices/phone-5", "DELETE", tokenA);
    assert.equal(second.status, 204);
});

test("a request with no login gets 401", async () => {
    const post = await api("/devices", "POST", undefined, {
        deviceId: "phone-6",
        pushToken: tokenText("six"),
        platform: "android",
    });
    assert.equal(post.status, 401);

    const del = await api("/devices/phone-6", "DELETE");
    assert.equal(del.status, 401);
});

after(async () => {
    await prisma.$disconnect();
});
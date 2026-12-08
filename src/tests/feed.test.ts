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

let ownerToken = "";
let ownerId = "";
let outsiderToken = "";
let teamId = "";
let originalIds: string[] = [];

// Setup: a team with 45 events. Every 5 events share the SAME timestamp.
before(async () => {
    const owner = await signup("feedowner");
    const outsider = await signup("feedoutsider");
    ownerToken = owner.token;
    ownerId = owner.userId;
    outsiderToken = outsider.token;

    const team = await api("/teams", "POST", ownerToken, { name: "Feed Cursor Team" });
    teamId = team.data.team?.id ?? team.data.id;

    const base = Date.now() - 60 * 60 * 1000;
    const rows = [];
    for (let i = 0; i < 45; i++) {
        rows.push({
            teamId,
            actorId: ownerId,
            type: "SHIFT_CREATED",
            summary: `event ${i + 1}`,
            createdAt: new Date(base - Math.floor(i / 5) * 60 * 1000),
        });
    }
    await prisma.activityEvent.createMany({ data: rows });

    const saved = await prisma.activityEvent.findMany({ where: { teamId } });
    originalIds = saved.map((e) => e.id);
});

const feedPath = (cursor?: string, limit = 20) =>
    `/teams/${teamId}/feed?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;

test("the first page has 20 items and a cursor", async () => {
    const res = await api(feedPath(), "GET", ownerToken);
    assert.equal(res.status, 200);
    assert.equal(res.data.items.length, 20);
    assert.ok(res.data.nextCursor);
});

test("walking every page returns all 45 items, each exactly once", async () => {
    const seen: string[] = [];
    let cursor: string | undefined;

    for (let guard = 0; guard < 10; guard++) {
        const res = await api(feedPath(cursor), "GET", ownerToken);
        assert.equal(res.status, 200);
        for (const item of res.data.items) {
            seen.push(item.id);
        }
        if (!res.data.nextCursor) {
            break;
        }
        cursor = res.data.nextCursor;
    }

    assert.equal(seen.length, 45);
    assert.equal(new Set(seen).size, 45);
    assert.deepEqual([...seen].sort(), [...originalIds].sort());
});

test("new events arriving between pages cause no repeats", async () => {
    const page1 = await api(feedPath(), "GET", ownerToken);
    const firstIds: string[] = page1.data.items.map((i: any) => i.id);

    // 3 newer events arrive while the user is reading
    await prisma.activityEvent.createMany({
        data: [1, 2, 3].map((n) => ({
            teamId,
            actorId: ownerId,
            type: "SHIFT_CREATED",
            summary: `new event ${n}`,
            createdAt: new Date(),
        })),
    });

    const page2 = await api(feedPath(page1.data.nextCursor), "GET", ownerToken);
    const secondIds: string[] = page2.data.items.map((i: any) => i.id);

    assert.equal(secondIds.length, 20);
    const all = [...firstIds, ...secondIds];
    assert.equal(new Set(all).size, 40);
});

test("a person outside the team gets 404", async () => {
    const res = await api(feedPath(), "GET", outsiderToken);
    assert.equal(res.status, 404);
});

test("a limit above 50 or a broken cursor gets 400", async () => {
    const tooMany = await api(feedPath(undefined, 100), "GET", ownerToken);
    assert.equal(tooMany.status, 400);

    const broken = await api(feedPath("this-is-not-a-cursor"), "GET", ownerToken);
    assert.equal(broken.status, 400);
});

after(async () => {
    await prisma.$disconnect();
});
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../lib/db.js";
import { prismaRead } from "../lib/readDb.js";
import { redis } from "../lib/redis.js";
import { dbForUser, markWrite } from "../lib/dbRouter.js";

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const noteKey = (id: string) => `ryw:${id}`;

let ownerId = "";
let ownerToken = "";
let strangerId = "";
let teamId = "";

before(async () => {
    const owner = await api("/auth/signup", "POST", undefined, {
        name: "dbrowner",
        email: `dbrowner-${unique}@test.com`,
        password: "password123",
    });
    ownerId = owner.data.user.id;
    ownerToken = owner.data.token;

    const stranger = await api("/auth/signup", "POST", undefined, {
        name: "dbrstranger",
        email: `dbrstranger-${unique}@test.com`,
        password: "password123",
    });
    strangerId = stranger.data.user.id;

    const team = await api("/teams", "POST", ownerToken, { name: "Router Team" });
    teamId = team.data.team?.id ?? team.data.id;
    // Creating a team is a successful write, so it noted the owner. Clear that note.
    await sleep(500);
    await redis.del(noteKey(ownerId));
});

test("a person with no recent write reads from the read connection", async () => {
    await redis.del(noteKey(ownerId));
    assert.equal(await dbForUser(ownerId), prismaRead);
});

test("with no signed-in person, reads use the read connection", async () => {
    assert.equal(await dbForUser(undefined), prismaRead);
});

test("after a write, the person reads from the primary", async () => {
    await markWrite(ownerId);
    assert.equal(await dbForUser(ownerId), prisma);
});

test("the note expires after at most 5 seconds", async () => {
    await markWrite(ownerId);
    const ttl = await redis.ttl(noteKey(ownerId));
    assert.ok(ttl > 0 && ttl <= 5);

    // Make it expire now, as if 5 seconds had passed
    await redis.del(noteKey(ownerId));
    assert.equal(await dbForUser(ownerId), prismaRead);
});

test("one person's write does not send other people to the primary", async () => {
    await markWrite(ownerId);
    assert.equal(await dbForUser(strangerId), prismaRead);
});

test("through the real server, a successful write creates the note", async () => {
    await redis.del(noteKey(ownerId));
    const res = await api(`/teams/${teamId}/shifts`, "POST", ownerToken, {
        startsAt: "2027-05-01T09:00:00Z",
        endsAt: "2027-05-01T17:00:00Z",
    });
    assert.equal(res.status, 201);

    await sleep(500); // the note is saved just after the response is sent
    assert.equal(await redis.exists(noteKey(ownerId)), 1);
});

test("through the real server, a failed write creates no note", async () => {
    await redis.del(noteKey(ownerId));
    const res = await api(`/teams/${teamId}/shifts`, "POST", ownerToken, {
        startsAt: "not-a-date",
        endsAt: "also-not-a-date",
    });
    assert.equal(res.status, 400);

    await sleep(500);
    assert.equal(await redis.exists(noteKey(ownerId)), 0);
});

after(async () => {
    await redis.del(noteKey(ownerId));
    await redis.quit();
    await prismaRead.$disconnect();
    await prisma.$disconnect();
});
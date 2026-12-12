import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../lib/db.js";
import { redis } from "../lib/redis.js";

const BASE = "http://localhost:3000";
const unique = Date.now();
const DAY = 24 * 60 * 60 * 1000;

async function api(
    path: string,
    method: string,
    token?: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {}
) {
    const res = await fetch(BASE + path, {
        method,
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...extraHeaders,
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

const renew = (team: string, token: string, key?: string) =>
    api(
        `/teams/${team}/subscription/renew`,
        "POST",
        token,
        undefined,
        key ? { "Idempotency-Key": key } : {}
    );

let ownerToken = "";
let staffToken = "";
let outsiderToken = "";
let notEndedTeam = "";
let fitsTeam = "";
let tooSmallTeam = "";
let noSubTeam = "";
let pastDueTeam = "";

// The limit is 5 per minute. Clear it between tests so they do not block each other.
beforeEach(async () => {
    const keys = await redis.keys("rl:renew:*");
    if (keys.length > 0) {
        await redis.del(...keys);
    }
});

async function makeTeam(name: string) {
    const team = await api("/teams", "POST", ownerToken, { name });
    return (team.data.team?.id ?? team.data.id) as string;
}

// Setup: an owner, a staff member, an outsider, and 5 teams in different states
before(async () => {
    const owner = await signup("renewowner");
    const staff = await signup("renewstaff");
    const outsider = await signup("renewoutsider");
    ownerToken = owner.token;
    staffToken = staff.token;
    outsiderToken = outsider.token;

    notEndedTeam = await makeTeam("Not Ended Team");
    fitsTeam = await makeTeam("Fits Team");
    tooSmallTeam = await makeTeam("Too Small Team");
    noSubTeam = await makeTeam("No Sub Team");
    pastDueTeam = await makeTeam("Past Due Team");

    // The staff member joins two teams, so those teams have 2 members
    for (const t of [fitsTeam, tooSmallTeam]) {
        await prisma.membership.create({
            data: { userId: staff.userId, teamId: t, role: "STAFF" },
        });
    }

    const now = Date.now();
    const sub = (teamId: string, status: "ACTIVE" | "PAST_DUE", end: number, extra = {}) =>
        prisma.subscription.create({
            data: {
                teamId,
                plan: "TEAM",
                seats: 5,
                status,
                periodStart: new Date(end - 30 * DAY),
                periodEnd: new Date(end),
                ...extra,
            },
        });

    await sub(notEndedTeam, "ACTIVE", now + 5 * DAY);
    // Pending downgrade to STARTER with 3 seats. The team has 2 members, so it fits.
    await sub(fitsTeam, "ACTIVE", now - DAY, { pendingPlan: "STARTER", pendingSeats: 3 });
    // Pending downgrade to STARTER with 1 seat. The team has 2 members, so it does NOT fit.
    await sub(tooSmallTeam, "ACTIVE", now - DAY, { pendingPlan: "STARTER", pendingSeats: 1 });
    await sub(pastDueTeam, "PAST_DUE", now - 4 * DAY, { graceEndsAt: new Date(now + DAY) });
});

test("a period that has not ended cannot be renewed (409)", async () => {
    const res = await renew(notEndedTeam, ownerToken, `notended-${unique}`);
    assert.equal(res.status, 409);
});

test("a team with no subscription gets 409", async () => {
    const res = await renew(noSubTeam, ownerToken, `nosub-${unique}`);
    assert.equal(res.status, 409);
});

test("a STAFF member cannot renew (403)", async () => {
    const res = await renew(fitsTeam, staffToken, `staff-${unique}`);
    assert.equal(res.status, 403);
});

test("someone outside the team gets 404", async () => {
    const res = await renew(fitsTeam, outsiderToken, `out-${unique}`);
    assert.equal(res.status, 404);
});

test("no Idempotency-Key gets 400", async () => {
    const res = await renew(fitsTeam, ownerToken);
    assert.equal(res.status, 400);
});

test("a pending downgrade that fits is used for the next price", async () => {
    const key = `fits-${unique}`;
    const res = await renew(fitsTeam, ownerToken, key);
    // 201 if Flutterwave answered, 502 if it did not. Either way the record must exist.
    assert.ok([201, 502].includes(res.status));

    const intent = await prisma.paymentIntent.findUniqueOrThrow({
        where: { idempotencyKey: key },
    });
    assert.equal(intent.kind, "RENEWAL");
    assert.equal(intent.plan, "STARTER");
    assert.equal(intent.seats, 3);
    assert.equal(intent.amountCents, 2000);

    // Nothing changes before the payment is confirmed
    const sub = await prisma.subscription.findUniqueOrThrow({ where: { teamId: fitsTeam } });
    assert.equal(sub.plan, "TEAM");
    assert.equal(sub.seats, 5);
    assert.equal(sub.status, "ACTIVE");
});

test("a pending downgrade that is too small is ignored", async () => {
    const key = `small-${unique}`;
    const res = await renew(tooSmallTeam, ownerToken, key);
    assert.ok([201, 502].includes(res.status));

    const intent = await prisma.paymentIntent.findUniqueOrThrow({
        where: { idempotencyKey: key },
    });
    assert.equal(intent.plan, "TEAM");
    assert.equal(intent.seats, 5);
    assert.equal(intent.amountCents, 5000);
});

test("a PAST_DUE subscription can renew", async () => {
    const key = `pastdue-${unique}`;
    const res = await renew(pastDueTeam, ownerToken, key);
    assert.ok([201, 502].includes(res.status));

    const intent = await prisma.paymentIntent.findUniqueOrThrow({
        where: { idempotencyKey: key },
    });
    assert.equal(intent.kind, "RENEWAL");
});

test("the same Idempotency-Key twice makes only one payment record", async () => {
    const key = `twice-${unique}`;
    await renew(pastDueTeam, ownerToken, key);
    const again = await renew(pastDueTeam, ownerToken, key);
    assert.equal(again.status, 200);
    assert.equal(again.data.duplicate, true);

    const count = await prisma.paymentIntent.count({ where: { idempotencyKey: key } });
    assert.equal(count, 1);
});

after(async () => {
    await redis.quit();
    await prisma.$disconnect();
});
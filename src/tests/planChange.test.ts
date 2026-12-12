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

let ownerToken = "";
let staffToken = "";
let outsiderToken = "";
let teamId = "";
let noSubTeamId = "";

const change = (
    team: string,
    token: string,
    plan: string,
    seats: number,
    key?: string
) =>
    api(
        `/teams/${team}/subscription/change`,
        "POST",
        token,
        { plan, seats },
        key ? { "Idempotency-Key": key } : {}
    );

// The limit is 5 per minute. Clear it between tests so they do not block each other.
beforeEach(async () => {
    const keys = await redis.keys("rl:plan-change:*");
    if (keys.length > 0) {
        await redis.del(...keys);
    }
});

// Setup: an owner, a staff member, an outsider, a team with an ACTIVE
// Team plan (15 seats, 10 days into a 30 day period), and a team with no subscription
before(async () => {
    const owner = await signup("planowner");
    const staff = await signup("planstaff");
    const outsider = await signup("planoutsider");
    ownerToken = owner.token;
    staffToken = staff.token;
    outsiderToken = outsider.token;

    const team = await api("/teams", "POST", ownerToken, { name: "Plan Change Team" });
    teamId = team.data.team?.id ?? team.data.id;
    await prisma.membership.create({
        data: { userId: staff.userId, teamId, role: "STAFF" },
    });

    const now = Date.now();
    await prisma.subscription.create({
        data: {
            teamId,
            plan: "TEAM",
            seats: 15,
            status: "ACTIVE",
            periodStart: new Date(now - 10 * DAY),
            periodEnd: new Date(now + 20 * DAY),
        },
    });

    const other = await api("/teams", "POST", ownerToken, { name: "No Subscription Team" });
    noSubTeamId = other.data.team?.id ?? other.data.id;
});

test("a downgrade is saved as pending, nothing is charged, the plan stays", async () => {
    const res = await change(teamId, ownerToken, "STARTER", 5, `down-${unique}`);
    assert.equal(res.status, 200);
    assert.equal(res.data.applied, "PERIOD_END");

    const sub = await prisma.subscription.findUniqueOrThrow({ where: { teamId } });
    assert.equal(sub.plan, "TEAM");
    assert.equal(sub.pendingPlan, "STARTER");
    assert.equal(sub.pendingSeats, 5);

    const intents = await prisma.paymentIntent.count({
        where: { idempotencyKey: `down-${unique}` },
    });
    assert.equal(intents, 0);
});

test("you cannot go below the number of people in the team (400)", async () => {
    const res = await change(teamId, ownerToken, "STARTER", 1, `few-${unique}`);
    assert.equal(res.status, 400);
});

test("a STAFF member cannot change the plan (403)", async () => {
    const res = await change(teamId, staffToken, "TEAM", 18, `staff-${unique}`);
    assert.equal(res.status, 403);
});

test("someone outside the team gets 404", async () => {
    const res = await change(teamId, outsiderToken, "TEAM", 18, `out-${unique}`);
    assert.equal(res.status, 404);
});

test("no Idempotency-Key gets 400", async () => {
    const res = await change(teamId, ownerToken, "TEAM", 18);
    assert.equal(res.status, 400);
});

test("a team with no subscription gets 409", async () => {
    const res = await change(noSubTeamId, ownerToken, "TEAM", 18, `nosub-${unique}`);
    assert.equal(res.status, 409);
});

test("choosing the same plan and seats gets 400", async () => {
    const res = await change(teamId, ownerToken, "TEAM", 15, `same-${unique}`);
    assert.equal(res.status, 400);
});

test("an upgrade saves a CHANGE payment of 600 cents and the plan does not change yet", async () => {
    const key = `up-${unique}`;
    const res = await change(teamId, ownerToken, "TEAM", 18, key);
    // 201 if Flutterwave answered, 502 if it did not. Either way the record must exist.
    assert.ok([201, 502].includes(res.status));

    const intent = await prisma.paymentIntent.findUniqueOrThrow({
        where: { idempotencyKey: key },
    });
    assert.equal(intent.kind, "CHANGE");
    assert.equal(intent.amountCents, 600);
    assert.equal(intent.seats, 18);

    const sub = await prisma.subscription.findUniqueOrThrow({ where: { teamId } });
    assert.equal(sub.seats, 15);
});

test("the same Idempotency-Key twice makes only one payment record", async () => {
    const key = `twice-${unique}`;
    await change(teamId, ownerToken, "TEAM", 20, key);
    const again = await change(teamId, ownerToken, "TEAM", 20, key);
    assert.equal(again.status, 200);
    assert.equal(again.data.duplicate, true);

    const count = await prisma.paymentIntent.count({ where: { idempotencyKey: key } });
    assert.equal(count, 1);
});

after(async () => {
    await redis.quit();
    await prisma.$disconnect();
});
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
let restrictedTeam = "";
let activeTeam = "";
let staffShiftId = "";
let extraShiftId = "";

const shiftBody = (day: number) => ({
    startsAt: `2027-04-${String(day).padStart(2, "0")}T09:00:00Z`,
    endsAt: `2027-04-${String(day).padStart(2, "0")}T17:00:00Z`,
});

// Clear the renew limit so it does not block the test
beforeEach(async () => {
    const keys = await redis.keys("rl:renew:*");
    if (keys.length > 0) {
        await redis.del(...keys);
    }
});

// Setup: an owner, a staff member, an outsider, and 2 teams
before(async () => {
    const owner = await signup("restrowner");
    const staff = await signup("reststaff");
    const outsider = await signup("restoutsider");
    ownerToken = owner.token;
    staffToken = staff.token;
    outsiderToken = outsider.token;

    const t1 = await api("/teams", "POST", ownerToken, { name: "Restricted Team" });
    restrictedTeam = t1.data.team?.id ?? t1.data.id;
    const t2 = await api("/teams", "POST", ownerToken, { name: "Active Team" });
    activeTeam = t2.data.team?.id ?? t2.data.id;

    await prisma.membership.create({
        data: { userId: staff.userId, teamId: restrictedTeam, role: "STAFF" },
    });

    // Two shifts are made BEFORE the team is restricted (no subscription yet, so allowed)
    const s1 = await api(`/teams/${restrictedTeam}/shifts`, "POST", ownerToken, {
        ...shiftBody(1),
        assignedTo: staff.userId,
    });
    staffShiftId = s1.data.shift.id;
    const s2 = await api(`/teams/${restrictedTeam}/shifts`, "POST", ownerToken, shiftBody(2));
    extraShiftId = s2.data.shift.id;

    const now = Date.now();
    // The restricted team: RESTRICTED, and its period ended (so renewal is allowed)
    await prisma.subscription.create({
        data: {
            teamId: restrictedTeam,
            plan: "TEAM",
            seats: 5,
            status: "RESTRICTED",
            periodStart: new Date(now - 40 * DAY),
            periodEnd: new Date(now - 10 * DAY),
        },
    });
    // The active team: a normal, paid subscription
    await prisma.subscription.create({
        data: {
            teamId: activeTeam,
            plan: "TEAM",
            seats: 5,
            status: "ACTIVE",
            periodStart: new Date(now - 10 * DAY),
            periodEnd: new Date(now + 20 * DAY),
        },
    });
});

test("a restricted team can still READ its shifts (200)", async () => {
    const res = await api(`/teams/${restrictedTeam}/shifts`, "GET", ownerToken);
    assert.equal(res.status, 200);
});

test("a restricted team cannot create a shift (402)", async () => {
    const res = await api(
        `/teams/${restrictedTeam}/shifts`,
        "POST",
        ownerToken,
        shiftBody(5)
    );
    assert.equal(res.status, 402);
});

test("a restricted team cannot delete a shift (402), and the shift stays", async () => {
    const res = await api(
        `/teams/${restrictedTeam}/shifts/${extraShiftId}`,
        "DELETE",
        ownerToken
    );
    assert.equal(res.status, 402);
    const still = await prisma.shift.count({ where: { id: extraShiftId } });
    assert.equal(still, 1);
});

test("a restricted team cannot invite (402)", async () => {
    const res = await api(`/teams/${restrictedTeam}/invites`, "POST", ownerToken, {
        email: `newperson-${unique}@test.com`,
        role: "STAFF",
    });
    assert.equal(res.status, 402);
});

test("a restricted team cannot decide a swap (402)", async () => {
    const res = await api(
        `/teams/${restrictedTeam}/swap-requests/any-id`,
        "PATCH",
        ownerToken,
        { decision: "REJECTED" }
    );
    assert.equal(res.status, 402);
});

test("a restricted team's staff cannot ask for a swap (402)", async () => {
    const res = await api(
        `/teams/${restrictedTeam}/shifts/${staffShiftId}/swap-requests`,
        "POST",
        staffToken
    );
    assert.equal(res.status, 402);
});

test("an outsider still gets 404, not 402", async () => {
    const res = await api(
        `/teams/${restrictedTeam}/shifts`,
        "POST",
        outsiderToken,
        shiftBody(6)
    );
    assert.equal(res.status, 404);
});

test("a restricted team can still renew", async () => {
    const key = `restr-renew-${unique}`;
    const res = await api(
        `/teams/${restrictedTeam}/subscription/renew`,
        "POST",
        ownerToken,
        undefined,
        { "Idempotency-Key": key }
    );
    // 201 if Flutterwave answered, 502 if it did not. Either way it was NOT blocked.
    assert.ok([201, 502].includes(res.status));
    const intent = await prisma.paymentIntent.findUniqueOrThrow({
        where: { idempotencyKey: key },
    });
    assert.equal(intent.kind, "RENEWAL");
});

test("an ACTIVE team is not blocked (201)", async () => {
    const res = await api(`/teams/${activeTeam}/shifts`, "POST", ownerToken, shiftBody(7));
    assert.equal(res.status, 201);
});

after(async () => {
    await redis.quit();
    await prisma.$disconnect();
});
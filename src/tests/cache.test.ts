import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../lib/db.js";
import { redis } from "../lib/redis.js";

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
let staffToken = "";
let teamId = "";
let firstShiftId = "";
let cacheKey = "";

const listShifts = () => api(`/teams/${teamId}/shifts`, "GET", ownerToken);

// Setup: an owner, a staff member, a team, and one shift for the staff member
before(async () => {
    const owner = await signup("cacheowner");
    const staff = await signup("cachestaff");
    ownerToken = owner.token;
    ownerId = owner.userId;
    staffToken = staff.token;

    const team = await api("/teams", "POST", ownerToken, { name: "Cache Test Team" });
    teamId = team.data.team?.id ?? team.data.id;
    cacheKey = `cache:shifts:${teamId}`;

    await prisma.membership.create({
        data: { userId: staff.userId, teamId, role: "STAFF" },
    });

    const shift = await api(`/teams/${teamId}/shifts`, "POST", ownerToken, {
        startsAt: "2026-12-10T09:00:00Z",
        endsAt: "2026-12-10T17:00:00Z",
        assignedTo: staff.userId,
    });
    firstShiftId = shift.data.shift.id;
});

test("the first list fills the cache, and it has a TTL of at most 60 seconds", async () => {
    const res = await listShifts();
    assert.equal(res.status, 200);
    assert.equal(res.data.shifts.length, 1);

    const ttl = await redis.ttl(cacheKey);
    assert.ok(ttl > 0 && ttl <= 60);
});

test("creating a shift clears the cache and the new shift shows at once", async () => {
    await listShifts(); // make sure the cache is filled

    const created = await api(`/teams/${teamId}/shifts`, "POST", ownerToken, {
        startsAt: "2026-12-11T09:00:00Z",
        endsAt: "2026-12-11T17:00:00Z",
    });
    assert.equal(created.status, 201);

    // Right after creating, the cached copy must be gone
    assert.equal(await redis.exists(cacheKey), 0);

    const res = await listShifts();
    assert.equal(res.data.shifts.length, 2);

    // Keep the id for the next test
    (globalThis as any).secondShiftId = created.data.shift.id;
});

test("deleting a shift clears the cache and it disappears at once", async () => {
    await listShifts();
    const secondShiftId = (globalThis as any).secondShiftId as string;

    const del = await api(
        `/teams/${teamId}/shifts/${secondShiftId}`,
        "DELETE",
        ownerToken
    );
    assert.equal(del.status, 200);

    const res = await listShifts();
    assert.equal(res.data.shifts.length, 1);
});

test("approving a swap clears the cache and the new person shows at once", async () => {
    await listShifts(); // fill the cache with the OLD assignee

    const swap = await api(
        `/teams/${teamId}/shifts/${firstShiftId}/swap-requests`,
        "POST",
        staffToken
    );
    assert.equal(swap.status, 201);

    const decided = await api(
        `/teams/${teamId}/swap-requests/${swap.data.swap.id}`,
        "PATCH",
        ownerToken,
        { decision: "APPROVED", assignTo: ownerId }
    );
    assert.equal(decided.status, 200);

    const res = await listShifts();
    const shift = res.data.shifts.find((s: any) => s.id === firstShiftId);
    assert.equal(shift.assignedTo, ownerId);
});

after(async () => {
    await redis.quit();
    await prisma.$disconnect();
});
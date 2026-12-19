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
let staffAToken = "";
let staffBToken = "";
let outsiderToken = "";
let teamId = "";
let shiftA = "";
let shiftB = "";
let swapA = "";

const mine = (token?: string) =>
    api(`/teams/${teamId}/swap-requests/mine`, "GET", token);

// Setup: an owner, 2 staff members (each with a shift and an open swap request), an outsider
before(async () => {
    const owner = await signup("msowner");
    const a = await signup("msstaffa");
    const b = await signup("msstaffb");
    const outsider = await signup("msoutsider");
    ownerToken = owner.token;
    staffAToken = a.token;
    staffBToken = b.token;
    outsiderToken = outsider.token;

    const team = await api("/teams", "POST", ownerToken, { name: "My Swaps Team" });
    teamId = team.data.team?.id ?? team.data.id;
    await prisma.membership.create({ data: { userId: a.userId, teamId, role: "STAFF" } });
    await prisma.membership.create({ data: { userId: b.userId, teamId, role: "STAFF" } });

    const s1 = await api(`/teams/${teamId}/shifts`, "POST", ownerToken, {
        startsAt: "2027-06-01T09:00:00Z",
        endsAt: "2027-06-01T17:00:00Z",
        assignedTo: a.userId,
    });
    shiftA = s1.data.shift.id;
    const s2 = await api(`/teams/${teamId}/shifts`, "POST", ownerToken, {
        startsAt: "2027-06-02T09:00:00Z",
        endsAt: "2027-06-02T17:00:00Z",
        assignedTo: b.userId,
    });
    shiftB = s2.data.shift.id;

    const r1 = await api(`/teams/${teamId}/shifts/${shiftA}/swap-requests`, "POST", staffAToken);
    swapA = r1.data.swap.id;
    await api(`/teams/${teamId}/shifts/${shiftB}/swap-requests`, "POST", staffBToken);
});

test("a staff member sees their own open request, with the right shift", async () => {
    const res = await mine(staffAToken);
    assert.equal(res.status, 200);
    assert.equal(res.data.swaps.length, 1);
    assert.equal(res.data.swaps[0].shiftId, shiftA);
});

test("another staff member's request does not appear in my list", async () => {
    const res = await mine(staffAToken);
    const shiftIds = res.data.swaps.map((s: any) => s.shiftId);
    assert.ok(!shiftIds.includes(shiftB));
});

test("the owner, who asked for nothing, sees an empty list", async () => {
    const res = await mine(ownerToken);
    assert.equal(res.status, 200);
    assert.equal(res.data.swaps.length, 0);
});

test("an outsider gets 404", async () => {
    const res = await mine(outsiderToken);
    assert.equal(res.status, 404);
});

test("without a login the answer is 401", async () => {
    const res = await mine();
    assert.equal(res.status, 401);
});

test("after a manager rejects it, the request disappears from my list", async () => {
    const decided = await api(
        `/teams/${teamId}/swap-requests/${swapA}`,
        "PATCH",
        ownerToken,
        { decision: "REJECTED" }
    );
    assert.equal(decided.status, 200);

    const res = await mine(staffAToken);
    assert.equal(res.data.swaps.length, 0);
});

after(async () => {
    await prisma.$disconnect();
});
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
let staffToken = "";
let otherStaffToken = "";
let outsiderToken = "";
let teamId = "";
let staffShiftId = "";
let otherShiftId = "";

// Setup: an owner, 2 staff, an outsider, one team, and one shift for each staff
before(async () => {
    const owner = await signup("owner");
    const staff = await signup("staff");
    const other = await signup("other");
    const outsider = await signup("outsider");
    ownerToken = owner.token;
    staffToken = staff.token;
    otherStaffToken = other.token;
    outsiderToken = outsider.token;

    const team = await api("/teams", "POST", ownerToken, { name: "Swap Test Team" });
    teamId = team.data.team?.id ?? team.data.id;

    await prisma.membership.create({
        data: { userId: staff.userId, teamId, role: "STAFF" },
    });
    await prisma.membership.create({
        data: { userId: other.userId, teamId, role: "STAFF" },
    });

    const s1 = await api(`/teams/${teamId}/shifts`, "POST", ownerToken, {
        startsAt: "2026-12-03T09:00:00Z",
        endsAt: "2026-12-03T17:00:00Z",
        assignedTo: staff.userId,
    });
    staffShiftId = s1.data.shift.id;

    const s2 = await api(`/teams/${teamId}/shifts`, "POST", ownerToken, {
        startsAt: "2026-12-04T09:00:00Z",
        endsAt: "2026-12-04T17:00:00Z",
        assignedTo: other.userId,
    });
    otherShiftId = s2.data.shift.id;
});

let swapId = "";

test("Staff can ask to swap their OWN shift (201)", async () => {
    const res = await api(
        `/teams/${teamId}/shifts/${staffShiftId}/swap-requests`,
        "POST",
        staffToken
    );
    assert.equal(res.status, 201);
    swapId = res.data.swap.id;
});

test("Staff cannot ask to swap someone else's shift (403)", async () => {
    const res = await api(
        `/teams/${teamId}/shifts/${otherShiftId}/swap-requests`,
        "POST",
        staffToken
    );
    assert.equal(res.status, 403);
});

test("Staff cannot approve a swap (403)", async () => {
    const res = await api(
        `/teams/${teamId}/swap-requests/${swapId}`,
        "PATCH",
        staffToken,
        { decision: "APPROVED" }
    );
    assert.equal(res.status, 403);
});

test("Another team cannot see this team's swap requests (404)", async () => {
    const res = await api(`/teams/${teamId}/swap-requests`, "GET", outsiderToken);
    assert.equal(res.status, 404);
});

test("Owner approves once (200), then a second decision is refused (409)", async () => {
    const first = await api(
        `/teams/${teamId}/swap-requests/${swapId}`,
        "PATCH",
        ownerToken,
        { decision: "REJECTED" }
    );
    assert.equal(first.status, 200);

    const second = await api(
        `/teams/${teamId}/swap-requests/${swapId}`,
        "PATCH",
        ownerToken,
        { decision: "APPROVED" }
    );
    assert.equal(second.status, 409);
});

after(async () => {
    await prisma.$disconnect();
});
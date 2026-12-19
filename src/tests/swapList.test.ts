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
let outsiderToken = "";
let teamId = "";
let otherTeamId = "";
let staffShiftId = "";
let otherTeamShiftId = "";
let ownerId = "";
let otherOwnerToken = "";

const list = (team: string, token: string) =>
    api(`/teams/${team}/swap-requests`, "GET", token);

before(async () => {
    const owner = await signup("slowner");
    const staff = await signup("slstaff");
    const outsider = await signup("sloutsider");
    const otherOwner = await signup("slotherowner");
    ownerToken = owner.token;
    ownerId = owner.userId;
    staffToken = staff.token;
    outsiderToken = outsider.token;
    otherOwnerToken = otherOwner.token;

    const team = await api("/teams", "POST", ownerToken, { name: "Swap List Team" });
    teamId = team.data.team?.id ?? team.data.id;
    await prisma.membership.create({ data: { userId: staff.userId, teamId, role: "STAFF" } });

    const other = await api("/teams", "POST", otherOwnerToken, { name: "Other Swap Team" });
    otherTeamId = other.data.team?.id ?? other.data.id;

    const s1 = await api(`/teams/${teamId}/shifts`, "POST", ownerToken, {
        startsAt: "2027-08-01T09:00:00Z",
        endsAt: "2027-08-01T17:00:00Z",
        assignedTo: staff.userId,
    });
    staffShiftId = s1.data.shift.id;

    const s2 = await api(`/teams/${otherTeamId}/shifts`, "POST", otherOwnerToken, {
        startsAt: "2027-08-05T09:00:00Z",
        endsAt: "2027-08-05T17:00:00Z",
    });
    otherTeamShiftId = s2.data.shift.id;

    // A normal request in my team
    await api(`/teams/${teamId}/shifts/${staffShiftId}/swap-requests`, "POST", staffToken);

    // A request in the OTHER team (made straight in the database)
    await prisma.swapRequest.create({
        data: { teamId: otherTeamId, shiftId: otherTeamShiftId, requestedBy: otherOwner.userId },
    });
});

test("the manager's list shows the requester's name and the shift time", async () => {
    const res = await list(teamId, ownerToken);
    assert.equal(res.status, 200);
    assert.equal(res.data.swaps.length, 1);
    const swap = res.data.swaps[0];
    assert.equal(swap.requesterName, "slstaff");
    assert.equal(new Date(swap.shiftStartsAt).toISOString(), "2027-08-01T09:00:00.000Z");
    assert.equal(new Date(swap.shiftEndsAt).toISOString(), "2027-08-01T17:00:00.000Z");
});

test("the old fields are still there", async () => {
    const res = await list(teamId, ownerToken);
    const swap = res.data.swaps[0];
    assert.ok(swap.id);
    assert.equal(swap.shiftId, staffShiftId);
    assert.equal(swap.status, "PENDING");
    assert.ok(swap.requestedBy);
});

test("a STAFF member cannot see the list (403)", async () => {
    const res = await list(teamId, staffToken);
    assert.equal(res.status, 403);
});

test("an outsider gets 404", async () => {
    const res = await list(teamId, outsiderToken);
    assert.equal(res.status, 404);
});

test("a request that points at another team's shift shows no time for it", async () => {
    // In MY team, make a request that points at the OTHER team's shift
    await prisma.swapRequest.create({
        data: { teamId, shiftId: otherTeamShiftId, requestedBy: ownerId },
    });

    const res = await list(teamId, ownerToken);
    const leaked = res.data.swaps.find((s: any) => s.shiftId === otherTeamShiftId);
    assert.ok(leaked);
    assert.equal(leaked.shiftStartsAt, null);
    assert.equal(leaked.shiftEndsAt, null);
});

test("another team's requests never show up in my list", async () => {
    const res = await list(teamId, ownerToken);
    const teamIds = new Set(res.data.swaps.map((s: any) => s.teamId));
    assert.deepEqual([...teamIds], [teamId]);
});

after(async () => {
    await prisma.$disconnect();
});
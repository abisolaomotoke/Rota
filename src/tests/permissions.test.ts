import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../lib/db.js";

const BASE = "http://localhost:3000";
const unique = Date.now();

// A small helper that calls your server like the app would
async function api(
    path: string,
    method: string,
    token?: string,
    body?: unknown
) {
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
let shiftId = "";

// Setup: 3 users, 1 team, 1 shift
before(async () => {
    const owner = await signup("owner");
    const staff = await signup("staff");
    const outsider = await signup("outsider");
    ownerToken = owner.token;
    staffToken = staff.token;
    outsiderToken = outsider.token;

    const team = await api("/teams", "POST", ownerToken, { name: "Test Team" });
    teamId = team.data.team?.id ?? team.data.id;

    // Put the staff user in the team as STAFF
    await prisma.membership.create({
        data: { userId: staff.userId, teamId, role: "STAFF" },
    });

    const shift = await api(`/teams/${teamId}/shifts`, "POST", ownerToken, {
        startsAt: "2026-12-01T09:00:00Z",
        endsAt: "2026-12-01T17:00:00Z",
    });
    shiftId = shift.data.shift.id;
});

test("Staff cannot delete a shift (403) and the shift stays", async () => {
    const del = await api(
        `/teams/${teamId}/shifts/${shiftId}`,
        "DELETE",
        staffToken
    );
    assert.equal(del.status, 403);

    const list = await api(`/teams/${teamId}/shifts`, "GET", ownerToken);
    assert.equal(list.data.shifts.length, 1);
});

test("Owner can create a shift (201)", async () => {
    const res = await api(`/teams/${teamId}/shifts`, "POST", ownerToken, {
        startsAt: "2026-12-02T09:00:00Z",
        endsAt: "2026-12-02T17:00:00Z",
    });
    assert.equal(res.status, 201);
});

test("Another team cannot see this team's shifts (404)", async () => {
    const res = await api(`/teams/${teamId}/shifts`, "GET", outsiderToken);
    assert.equal(res.status, 404);
});

after(async () => {
    await prisma.$disconnect();
});
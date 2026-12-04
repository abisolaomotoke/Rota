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
let inviteeToken = "";
let inviteeId = "";
let outsiderToken = "";
let teamId = "";
let inviteToken = "";

// Setup: an owner, the person to invite, an outsider, and one team
before(async () => {
    const owner = await signup("owner");
    const invitee = await signup("invitee");
    const outsider = await signup("outsider");
    ownerToken = owner.token;
    inviteeToken = invitee.token;
    inviteeId = invitee.userId;
    outsiderToken = outsider.token;

    const team = await api("/teams", "POST", ownerToken, { name: "Invite Test Team" });
    teamId = team.data.team?.id ?? team.data.id;
});

test("Owner can create an invite and gets a token (201)", async () => {
    const res = await api(`/teams/${teamId}/invites`, "POST", ownerToken, {
        email: `invitee-${unique}@test.com`,
        role: "STAFF",
    });
    assert.equal(res.status, 201);
    assert.ok(res.data.token);
    inviteToken = res.data.token;
});

test("A person outside the team cannot create an invite (404)", async () => {
    const res = await api(`/teams/${teamId}/invites`, "POST", outsiderToken, {
        email: "someone@test.com",
        role: "STAFF",
    });
    assert.equal(res.status, 404);
});

test("The wrong person cannot use someone else's token (404)", async () => {
    const res = await api("/invites/accept", "POST", outsiderToken, {
        token: inviteToken,
    });
    assert.equal(res.status, 404);
});

test("The invited person joins the team as STAFF (200)", async () => {
    const res = await api("/invites/accept", "POST", inviteeToken, {
        token: inviteToken,
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.role, "STAFF");

    // The correct record must exist in the database
    const row = await prisma.membership.findUnique({
        where: { userId_teamId: { userId: inviteeId, teamId } },
    });
    assert.equal(row?.role, "STAFF");
});

test("A STAFF member cannot create an invite (403)", async () => {
    const res = await api(`/teams/${teamId}/invites`, "POST", inviteeToken, {
        email: "another@test.com",
        role: "STAFF",
    });
    assert.equal(res.status, 403);
});

test("An invite cannot be used twice (404)", async () => {
    const res = await api("/invites/accept", "POST", inviteeToken, {
        token: inviteToken,
    });
    assert.equal(res.status, 404);
});

test("Nobody can be invited as OWNER (400)", async () => {
    const res = await api(`/teams/${teamId}/invites`, "POST", ownerToken, {
        email: "boss@test.com",
        role: "OWNER",
    });
    assert.equal(res.status, 400);
});

after(async () => {
    await prisma.$disconnect();
});
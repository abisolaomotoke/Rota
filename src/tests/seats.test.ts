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

let ownerToken = "";
let teamId = "";

function invite(n: number) {
    return api(`/teams/${teamId}/invites`, "POST", ownerToken, {
        email: `seat${n}-${unique}@test.com`,
        role: "STAFF",
    });
}

// Setup: one owner and one team with no subscription
before(async () => {
    const s = await api("/auth/signup", "POST", undefined, {
        name: "seatowner",
        email: `seatowner-${unique}@test.com`,
        password: "password123",
    });
    ownerToken = s.data.token;
    const team = await api("/teams", "POST", ownerToken, { name: "Seat Test Team" });
    teamId = team.data.team?.id ?? team.data.id;
});

test("with no subscription, 4 invites work (owner + 4 = 5 people)", async () => {
    for (let n = 1; n <= 4; n++) {
        const res = await invite(n);
        assert.equal(res.status, 201);
    }
});

test("the next invite is refused (403)", async () => {
    const res = await invite(5);
    assert.equal(res.status, 403);
});

test("with a 7-seat subscription, an invite works again (201)", async () => {
    await prisma.subscription.create({
        data: {
            teamId,
            plan: "TEAM",
            seats: 7,
            status: "ACTIVE",
            periodStart: new Date(),
            periodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
    });
    const res = await invite(6);
    assert.equal(res.status, 201);
});

after(async () => {
    await prisma.$disconnect();
});
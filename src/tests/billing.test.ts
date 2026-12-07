import "dotenv/config";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../lib/db.js";

const BASE = "http://localhost:3000";
const unique = Date.now();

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

before(async () => {
    const owner = await signup("billowner");
    const staff = await signup("billstaff");
    const outsider = await signup("billoutsider");
    ownerToken = owner.token;
    staffToken = staff.token;
    outsiderToken = outsider.token;

    const team = await api("/teams", "POST", ownerToken, { name: "Billing Test Team" });
    teamId = team.data.team?.id ?? team.data.id;

    await prisma.membership.create({
        data: { userId: staff.userId, teamId, role: "STAFF" },
    });
});

const goodEvent = {
    event: "charge.completed",
    data: { id: unique, tx_ref: `rota-test-${unique}` },
};

test("a webhook with the wrong secret is refused (401)", async () => {
    const res = await api("/webhooks/flutterwave", "POST", undefined, goodEvent, {
        "verif-hash": "this-is-not-the-secret",
    });
    assert.equal(res.status, 401);
});

test("a webhook with no secret header is refused (401)", async () => {
    const res = await api("/webhooks/flutterwave", "POST", undefined, goodEvent);
    assert.equal(res.status, 401);
});

test("the same webhook sent 3 times is saved only once", async () => {
    const headers = { "verif-hash": process.env.FLW_SECRET_HASH! };

    const first = await api("/webhooks/flutterwave", "POST", undefined, goodEvent, headers);
    const second = await api("/webhooks/flutterwave", "POST", undefined, goodEvent, headers);
    const third = await api("/webhooks/flutterwave", "POST", undefined, goodEvent, headers);

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(third.status, 200);

    const rows = await prisma.webhookEvent.count({
        where: { eventKey: `charge.completed:${unique}` },
    });
    assert.equal(rows, 1);

    // No payment was ever asked for with this reference, so nothing was given
    const subs = await prisma.subscription.count({ where: { teamId } });
    assert.equal(subs, 0);
});

test("checkout without an Idempotency-Key is refused (400)", async () => {
    const res = await api(`/teams/${teamId}/checkout`, "POST", ownerToken, {
        plan: "TEAM",
        seats: 5,
    });
    assert.equal(res.status, 400);
});

test("a STAFF member cannot start a checkout (403)", async () => {
    const res = await api(
        `/teams/${teamId}/checkout`,
        "POST",
        staffToken,
        { plan: "TEAM", seats: 5 },
        { "Idempotency-Key": `staff-key-${unique}` }
    );
    assert.equal(res.status, 403);
});

test("someone outside the team cannot start a checkout (404)", async () => {
    const res = await api(
        `/teams/${teamId}/checkout`,
        "POST",
        outsiderToken,
        { plan: "TEAM", seats: 5 },
        { "Idempotency-Key": `outsider-key-${unique}` }
    );
    assert.equal(res.status, 404);
});

test("Starter cannot have 6 seats (400)", async () => {
    const res = await api(
        `/teams/${teamId}/checkout`,
        "POST",
        ownerToken,
        { plan: "STARTER", seats: 6 },
        { "Idempotency-Key": `starter-key-${unique}` }
    );
    assert.equal(res.status, 400);
});

after(async () => {
    await prisma.$disconnect();
});
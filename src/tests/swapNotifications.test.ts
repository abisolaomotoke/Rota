import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../lib/db.js";
import { notificationQueue, webhookQueue } from "../lib/queue.js";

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Look in every state, because the worker may already have taken the job.
async function findJobs(match: (data: any) => boolean) {
    for (let i = 0; i < 20; i++) {
        const jobs = await notificationQueue.getJobs(
            ["waiting", "active", "delayed", "completed", "failed"],
            0,
            -1
        );
        // The worker can move a job between states while we look, so count each job id once
        const seen = new Set<string>();
        const found = jobs.filter((j) => {
            if (!j || !match(j.data)) {
                return false;
            }
            const id = String(j.id);
            if (seen.has(id)) {
                return false;
            }
            seen.add(id);
            return true;
        });
        if (found.length > 0) {
            return found;
        }
        await sleep(250);
    }
    return [];
}

let ownerToken = "";
let ownerId = "";
let staffToken = "";
let staffId = "";
let otherId = "";
let teamId = "";

async function makeShift(day: number) {
    const res = await api(`/teams/${teamId}/shifts`, "POST", ownerToken, {
        startsAt: `2027-03-${String(day).padStart(2, "0")}T09:00:00Z`,
        endsAt: `2027-03-${String(day).padStart(2, "0")}T17:00:00Z`,
        assignedTo: staffId,
    });
    return res.data.shift.id as string;
}

// Setup: an owner, a staff member, a third team member, and one team
before(async () => {
    const owner = await signup("swapnotifowner");
    const staff = await signup("swapnotifstaff");
    const other = await signup("swapnotifother");
    ownerToken = owner.token;
    ownerId = owner.userId;
    staffToken = staff.token;
    staffId = staff.userId;
    otherId = other.userId;

    const team = await api("/teams", "POST", ownerToken, { name: "Swap Notif Team" });
    teamId = team.data.team?.id ?? team.data.id;

    await prisma.membership.create({ data: { userId: staffId, teamId, role: "STAFF" } });
    await prisma.membership.create({ data: { userId: otherId, teamId, role: "STAFF" } });
});

test("asking for a swap notifies the owner, and not the person who asked", async () => {
    const shiftId = await makeShift(1);
    const swap = await api(
        `/teams/${teamId}/shifts/${shiftId}/swap-requests`,
        "POST",
        staffToken
    );
    assert.equal(swap.status, 201);
    const swapId = swap.data.swap.id as string;

    const toOwner = await findJobs(
        (d) => d.userId === ownerId && d.type === "SWAP" && d.data?.id === swapId
    );
    assert.equal(toOwner.length, 1);

    const toAsker = await findJobs(
        (d) => d.userId === staffId && d.title === "Swap request" && d.data?.id === swapId
    );
    assert.equal(toAsker.length, 0);
});

test("rejecting a swap notifies the person who asked", async () => {
    const shiftId = await makeShift(2);
    const swap = await api(
        `/teams/${teamId}/shifts/${shiftId}/swap-requests`,
        "POST",
        staffToken
    );
    const swapId = swap.data.swap.id as string;

    const decided = await api(
        `/teams/${teamId}/swap-requests/${swapId}`,
        "PATCH",
        ownerToken,
        { decision: "REJECTED" }
    );
    assert.equal(decided.status, 200);

    const toAsker = await findJobs(
        (d) =>
            d.userId === staffId &&
            d.title === "Swap request answered" &&
            d.data?.id === shiftId &&
            String(d.body).includes("rejected")
    );
    assert.equal(toAsker.length, 1);
});

test("approving a swap to someone else notifies both people", async () => {
    const shiftId = await makeShift(3);
    const swap = await api(
        `/teams/${teamId}/shifts/${shiftId}/swap-requests`,
        "POST",
        staffToken
    );
    const swapId = swap.data.swap.id as string;

    const decided = await api(
        `/teams/${teamId}/swap-requests/${swapId}`,
        "PATCH",
        ownerToken,
        { decision: "APPROVED", assignTo: otherId }
    );
    assert.equal(decided.status, 200);

    const toAsker = await findJobs(
        (d) =>
            d.userId === staffId &&
            d.title === "Swap request answered" &&
            d.data?.id === shiftId &&
            String(d.body).includes("approved")
    );
    assert.equal(toAsker.length, 1);

    const toNewPerson = await findJobs(
        (d) =>
            d.userId === otherId &&
            d.type === "SHIFT_CHANGE" &&
            d.title === "New shift" &&
            d.data?.id === shiftId
    );
    assert.equal(toNewPerson.length, 1);
});

after(async () => {
    await notificationQueue.close();
    await webhookQueue.close();
    await prisma.$disconnect();
});
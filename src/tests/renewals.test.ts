import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../lib/db.js";
import { notificationQueue, webhookQueue } from "../lib/queue.js";
import { processRenewals, GRACE_DAYS } from "../services/renewals.js";

const unique = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A team with one OWNER, made straight in the database
async function makeTeam(name: string) {
    const user = await prisma.user.create({
        data: { name, email: `${name}-${unique}@test.com`, passwordHash: "not-used" },
    });
    const team = await prisma.team.create({ data: { name: `${name} team` } });
    await prisma.membership.create({
        data: { userId: user.id, teamId: team.id, role: "OWNER" },
    });
    return { userId: user.id, teamId: team.id };
}

async function makeSub(
    teamId: string,
    status: "ACTIVE" | "PAST_DUE",
    periodEnd: Date,
    graceEndsAt?: Date
) {
    return prisma.subscription.create({
        data: {
            teamId,
            plan: "TEAM",
            seats: 5,
            status,
            periodStart: new Date(periodEnd.getTime() - 30 * DAY),
            periodEnd,
            graceEndsAt: graceEndsAt ?? null,
        },
    });
}

// Count matching jobs in every state. Each job id is counted once.
async function countJobs(match: (data: any) => boolean) {
    await sleep(1500); // give the queue a moment
    const jobs = await notificationQueue.getJobs(
        ["waiting", "active", "delayed", "completed", "failed"],
        0,
        -1
    );
    const seen = new Set<string>();
    for (const j of jobs) {
        if (j && match(j.data)) {
            seen.add(String(j.id));
        }
    }
    return seen.size;
}

test("an ended period becomes PAST_DUE, with 3 days of grace and ONE notice", async () => {
    const { userId, teamId } = await makeTeam("renewa");
    await makeSub(teamId, "ACTIVE", new Date(Date.now() - DAY));

    const before = Date.now();
    await processRenewals();

    const sub = await prisma.subscription.findUniqueOrThrow({ where: { teamId } });
    assert.equal(sub.status, "PAST_DUE");
    const graceMs = sub.graceEndsAt!.getTime() - before;
    assert.ok(Math.abs(graceMs - GRACE_DAYS * DAY) < 60 * 1000);

    const notices = await countJobs(
        (d) =>
            d.userId === userId &&
            d.type === "BILLING" &&
            d.title === "Payment due" &&
            d.data?.id === teamId
    );
    assert.equal(notices, 1);
});

test("running the job again does not notify the owner twice", async () => {
    const { userId, teamId } = await makeTeam("renewb");
    await makeSub(teamId, "ACTIVE", new Date(Date.now() - DAY));

    await processRenewals();
    await processRenewals();

    const notices = await countJobs(
        (d) => d.userId === userId && d.title === "Payment due" && d.data?.id === teamId
    );
    assert.equal(notices, 1);
});

test("a period that has not ended is left alone", async () => {
    const { teamId } = await makeTeam("renewc");
    await makeSub(teamId, "ACTIVE", new Date(Date.now() + 5 * DAY));

    await processRenewals();

    const sub = await prisma.subscription.findUniqueOrThrow({ where: { teamId } });
    assert.equal(sub.status, "ACTIVE");
});

test("a finished grace period becomes RESTRICTED and the owner is told", async () => {
    const { userId, teamId } = await makeTeam("renewd");
    await makeSub(
        teamId,
        "PAST_DUE",
        new Date(Date.now() - 5 * DAY),
        new Date(Date.now() - 60 * 60 * 1000)
    );

    await processRenewals();

    const sub = await prisma.subscription.findUniqueOrThrow({ where: { teamId } });
    assert.equal(sub.status, "RESTRICTED");

    const notices = await countJobs(
        (d) =>
            d.userId === userId &&
            d.title === "Access restricted" &&
            d.data?.id === teamId
    );
    assert.equal(notices, 1);
});

test("a grace period that has not ended is left alone", async () => {
    const { teamId } = await makeTeam("renewe");
    await makeSub(
        teamId,
        "PAST_DUE",
        new Date(Date.now() - DAY),
        new Date(Date.now() + 2 * DAY)
    );

    await processRenewals();

    const sub = await prisma.subscription.findUniqueOrThrow({ where: { teamId } });
    assert.equal(sub.status, "PAST_DUE");
});

after(async () => {
    await notificationQueue.close();
    await webhookQueue.close();
    await prisma.$disconnect();
});
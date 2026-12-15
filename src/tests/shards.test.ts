import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { allShards, shardFor, shardIndexFor, closeShards } from "../lib/shards.js";

const unique = Date.now();

function rows(teamId: string, count: number) {
    return Array.from({ length: count }, (_, i) => ({
        id: crypto.randomUUID(),
        teamId,
        actorId: "test-actor",
        type: "SHIFT_CREATED",
        summary: `test event ${i + 1}`,
    }));
}

test("the same team id always gives the same shard", () => {
    const id = `test-shard-${unique}-fixed`;
    const first = shardIndexFor(id);
    for (let i = 0; i < 100; i++) {
        assert.equal(shardIndexFor(id), first);
    }
});

test("the answer is always shard 0 or shard 1", () => {
    for (let i = 0; i < 200; i++) {
        const index = shardIndexFor(crypto.randomUUID());
        assert.ok(index === 0 || index === 1);
    }
});

test("1000 random team ids spread between 40% and 60%", () => {
    let onZero = 0;
    for (let i = 0; i < 1000; i++) {
        if (shardIndexFor(crypto.randomUUID()) === 0) {
            onZero++;
        }
    }
    assert.ok(onZero >= 400 && onZero <= 600, `shard 0 got ${onZero} of 1000`);
});

test("a team's rows go to its own shard, and the other shard has none", async () => {
    const teamId = `test-shard-${unique}-own`;
    const mine = shardIndexFor(teamId);
    const other = 1 - mine;

    await shardFor(teamId).activityEvent.createMany({ data: rows(teamId, 7) });

    const inMine = await allShards()[mine]!.activityEvent.count({ where: { teamId } });
    const inOther = await allShards()[other]!.activityEvent.count({ where: { teamId } });
    assert.equal(inMine, 7);
    assert.equal(inOther, 0);
});

test("reading a team's data from the wrong shard finds nothing", async () => {
    const teamId = `test-shard-${unique}-wrong`;
    const mine = shardIndexFor(teamId);
    await shardFor(teamId).activityEvent.createMany({ data: rows(teamId, 4) });

    const wrongShard = allShards()[1 - mine]!;
    const found = await wrongShard.activityEvent.findMany({ where: { teamId } });
    assert.equal(found.length, 0);
});

test("a question without a team id must ask both shards, and the answers add up", async () => {
    const a = `test-shard-${unique}-both-a`;
    const b = `test-shard-${unique}-both-b`;
    await shardFor(a).activityEvent.createMany({ data: rows(a, 3) });
    await shardFor(b).activityEvent.createMany({ data: rows(b, 5) });

    const counts = await Promise.all(
        allShards().map((s) =>
            s.activityEvent.count({
                where: { teamId: { in: [a, b] } },
            })
        )
    );
    assert.equal(counts.length, 2);
    assert.equal(counts[0]! + counts[1]!, 8);
});

after(async () => {
    // Clean up the rows these tests made
    for (const shard of allShards()) {
        await shard.activityEvent.deleteMany({
            where: { teamId: { startsWith: `test-shard-${unique}` } },
        });
    }
    await closeShards();
});
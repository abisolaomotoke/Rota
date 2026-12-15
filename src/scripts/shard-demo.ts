import crypto from "node:crypto";
import { allShards, shardFor, shardIndexFor, closeShards } from "../lib/shards.js";

const NORMAL_TEAMS = 100;
const EVENTS_PER_TEAM = 100;
const VIRAL_EVENTS = 5000;

function makeRows(teamId: string, count: number) {
    const base = Date.now();
    return Array.from({ length: count }, (_, i) => ({
        id: crypto.randomUUID(),
        teamId,
        actorId: "demo-actor",
        type: "SHIFT_CREATED",
        summary: `demo event ${i + 1}`,
        createdAt: new Date(base - i * 1000),
    }));
}

// Count the demo events in each shard
async function countPerShard() {
    return Promise.all(
        allShards().map((s) =>
            s.activityEvent.count({ where: { teamId: { startsWith: "demo-" } } })
        )
    );
}

async function main() {
    // Clean up the rows of any earlier run, so the script can run again
    for (const shard of allShards()) {
        await shard.activityEvent.deleteMany({ where: { teamId: { startsWith: "demo-" } } });
    }

    // Stage 1: 100 normal teams
    const teamIds = Array.from({ length: NORMAL_TEAMS }, () => `demo-${crypto.randomUUID()}`);
    const teamsPerShard: number[] = [0, 0];
    for (const id of teamIds) {
        const index = shardIndexFor(id);
        teamsPerShard[index] = (teamsPerShard[index] ?? 0) + 1;
        await shardFor(id).activityEvent.createMany({ data: makeRows(id, EVENTS_PER_TEAM) });
    }

    const afterNormal = await countPerShard();
    console.log("STAGE 1: 100 normal teams, 100 events each");
    console.log(`  teams:  shard A = ${teamsPerShard[0]}, shard B = ${teamsPerShard[1]}`);
    console.log(`  events: shard A = ${afterNormal[0]}, shard B = ${afterNormal[1]}`);

    // Stage 2: one viral team with 5,000 events. All of them go to ONE shard.
    const viralId = `demo-viral-${crypto.randomUUID()}`;
    const viralShard = shardIndexFor(viralId);
    for (let done = 0; done < VIRAL_EVENTS; done += 1000) {
        await shardFor(viralId).activityEvent.createMany({ data: makeRows(viralId, 1000) });
    }

    const afterViral = await countPerShard();
    console.log("STAGE 2: one viral team adds 5000 events");
    console.log(`  the viral team landed on shard ${viralShard === 0 ? "A" : "B"}`);
    console.log(`  events: shard A = ${afterViral[0]}, shard B = ${afterViral[1]}`);
}

main()
    .catch((e) => {
        console.error(e);
        process.exit(1);
    })
    .finally(() => closeShards());
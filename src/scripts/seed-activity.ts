import bcrypt from "bcryptjs";
import { prisma } from "../lib/db.js";

const TOTAL = 10000;
const BATCH = 1000;
const TYPES = ["SHIFT_CREATED", "SWAP_REQUESTED", "SWAP_APPROVED", "SHIFT_CHANGED"];

async function main() {
    const unique = Date.now();

    // A test user, a test team, and the owner link
    const user = await prisma.user.create({
        data: {
            name: "Feed Seeder",
            email: `feedseed-${unique}@test.com`,
            passwordHash: await bcrypt.hash("password123", 12),
        },
    });
    const team = await prisma.team.create({ data: { name: "Feed Test Team" } });
    await prisma.membership.create({
        data: { userId: user.id, teamId: team.id, role: "OWNER" },
    });

    // 10,000 events. Every 5 events share the SAME timestamp on purpose.
    const base = Date.now();
    for (let start = 0; start < TOTAL; start += BATCH) {
        const rows = [];
        for (let i = start; i < start + BATCH; i++) {
            const createdAt = new Date(base - Math.floor(i / 5) * 60 * 1000);
            const type = TYPES[i % TYPES.length]!;
            rows.push({
                teamId: team.id,
                actorId: user.id,
                type,
                summary: `${type} number ${i + 1}`,
                createdAt,
            });
        }
        await prisma.activityEvent.createMany({ data: rows });
    }

    const count = await prisma.activityEvent.count({ where: { teamId: team.id } });
    console.log(`Seeded ${count} events`);
    console.log(`email: feedseed-${unique}@test.com`);
    console.log(`password: password123`);
    console.log(`teamId: ${team.id}`);
}

main()
    .catch((e) => {
        console.error(e);
        process.exit(1);
    })
    .finally(() => prisma.$disconnect());
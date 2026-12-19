import bcrypt from "bcryptjs";
import { prisma } from "../lib/db.js";

// Makes a demo owner, a demo staff member, and 2 teams, straight in the database.
// All values are test data. The password is the same one we use for every test user.
async function main() {
    const unique = Date.now();
    const passwordHash = await bcrypt.hash("password123", 12);
    const DAY = 24 * 60 * 60 * 1000;

    const owner = await prisma.user.create({
        data: { name: "Demo Owner", email: `demoowner-${unique}@test.com`, passwordHash },
    });
    const staff = await prisma.user.create({
        data: { name: "Demo Staff", email: `demostaff-${unique}@test.com`, passwordHash },
    });

    async function makeTeam(name: string, restricted: boolean) {
        const team = await prisma.team.create({ data: { name } });
        await prisma.membership.create({ data: { userId: owner.id, teamId: team.id, role: "OWNER" } });
        await prisma.membership.create({ data: { userId: staff.id, teamId: team.id, role: "STAFF" } });

        // One shift for the staff member, one for the owner
        await prisma.shift.create({
            data: {
                teamId: team.id,
                assignedTo: staff.id,
                startsAt: new Date("2027-07-01T09:00:00Z"),
                endsAt: new Date("2027-07-01T17:00:00Z"),
                createdById: owner.id,
            },
        });
        await prisma.shift.create({
            data: {
                teamId: team.id,
                assignedTo: owner.id,
                startsAt: new Date("2027-07-02T09:00:00Z"),
                endsAt: new Date("2027-07-02T17:00:00Z"),
                createdById: owner.id,
            },
        });

        if (restricted) {
            // A subscription whose grace period is over: the server refuses all writes (402)
            await prisma.subscription.create({
                data: {
                    teamId: team.id,
                    plan: "TEAM",
                    seats: 5,
                    status: "RESTRICTED",
                    periodStart: new Date(Date.now() - 40 * DAY),
                    periodEnd: new Date(Date.now() - 10 * DAY),
                },
            });
        }
    }

    await makeTeam("Swap Demo Team", false);
    await makeTeam("Restricted Demo Team", true);

    console.log("Demo data made.");
    console.log(`staff email:  demostaff-${unique}@test.com`);
    console.log(`owner email:  demoowner-${unique}@test.com`);
    console.log("password for both: password123");
}

main()
    .catch((e) => {
        console.error(e);
        process.exit(1);
    })
    .finally(() => prisma.$disconnect());
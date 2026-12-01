import { prisma } from "../lib/db.js";

export type LedgerInput = {
    teamId: string;
    type: "CHARGE" | "CREDIT" | "REFUND";
    amountCents: number;
    description: string;
    idempotencyKey: string;
    providerRef?: string;
};

// The ONLY way to write to the ledger. It adds a row.
// There is no function to edit or delete a row on purpose.
// A mistake is fixed by adding a new row (for example a REFUND).
export async function addLedgerEntry(input: LedgerInput) {
    // Money must be a whole number of cents, and more than zero
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
        throw new Error("amountCents must be a whole number above 0");
    }
    if (!input.idempotencyKey) {
        throw new Error("idempotencyKey is required");
    }

    try {
        const entry = await prisma.ledgerEntry.create({
            data: {
                teamId: input.teamId,
                type: input.type,
                amountCents: input.amountCents,
                description: input.description,
                idempotencyKey: input.idempotencyKey,
                providerRef: input.providerRef ?? null,
            },
        });
        return { entry, duplicate: false };
    } catch (e) {
        // P2002 means the idempotencyKey already exists.
        // The same payment arrived twice, so we return the old row.
        if ((e as { code?: string }).code === "P2002") {
            const existing = await prisma.ledgerEntry.findUniqueOrThrow({
                where: { idempotencyKey: input.idempotencyKey },
            });
            return { entry: existing, duplicate: true };
        }
        throw e;
    }
}

// Read the ledger of one team, newest first
export async function listLedger(teamId: string) {
    return prisma.ledgerEntry.findMany({
        where: { teamId },
        orderBy: { createdAt: "desc" },
    });
}
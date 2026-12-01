import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../lib/db.js";
import { addLedgerEntry, listLedger } from "../services/ledger.js";

const unique = Date.now();
let teamId = "";

// Setup: one test team
before(async () => {
    const team = await prisma.team.create({ data: { name: `Ledger Test ${unique}` } });
    teamId = team.id;
});

test("a charge is saved as whole cents", async () => {
    const r = await addLedgerEntry({
        teamId,
        type: "CHARGE",
        amountCents: 2000,
        description: "Upgrade Starter to Team",
        idempotencyKey: `key-1-${unique}`,
    });
    assert.equal(r.duplicate, false);
    assert.equal(r.entry.amountCents, 2000);
});

test("the same idempotency key is saved only once", async () => {
    const input = {
        teamId,
        type: "CHARGE" as const,
        amountCents: 500,
        description: "Webhook sent 3 times",
        idempotencyKey: `key-2-${unique}`,
    };
    const first = await addLedgerEntry(input);
    const second = await addLedgerEntry(input);
    const third = await addLedgerEntry(input);

    assert.equal(first.duplicate, false);
    assert.equal(second.duplicate, true);
    assert.equal(third.duplicate, true);

    const rows = await prisma.ledgerEntry.count({
        where: { idempotencyKey: input.idempotencyKey },
    });
    assert.equal(rows, 1);
});

test("decimals, zero and negative amounts are refused", async () => {
    const base = {
        teamId,
        type: "CHARGE" as const,
        description: "bad amount",
    };
    await assert.rejects(
        addLedgerEntry({ ...base, amountCents: 19.99, idempotencyKey: `bad-1-${unique}` })
    );
    await assert.rejects(
        addLedgerEntry({ ...base, amountCents: 0, idempotencyKey: `bad-2-${unique}` })
    );
    await assert.rejects(
        addLedgerEntry({ ...base, amountCents: -100, idempotencyKey: `bad-3-${unique}` })
    );
});

test("a refund is a NEW row and the old charge stays", async () => {
    await addLedgerEntry({
        teamId,
        type: "REFUND",
        amountCents: 2000,
        description: "Refund for the upgrade",
        idempotencyKey: `key-3-${unique}`,
    });
    const rows = await listLedger(teamId);
    const types = rows.map((r) => r.type);
    assert.ok(types.includes("CHARGE"));
    assert.ok(types.includes("REFUND"));
});

after(async () => {
    await prisma.$disconnect();
});
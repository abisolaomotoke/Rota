import { test } from "node:test";
import assert from "node:assert/strict";
import { monthlyCost, prorate } from "../services/proration.js";

// 1. UPGRADE: the paper's example. Starter to Team, 20 of 30 days left.
test("upgrade Starter to Team with 20 days left charges 2000 cents", () => {
    const r = prorate({
        from: { plan: "STARTER", seats: 5 },
        to: { plan: "TEAM", seats: 5 },
        daysLeft: 20,
        daysInPeriod: 30,
    });
    assert.equal(r.creditCents, 1333);
    assert.equal(r.costCents, 3333);
    assert.equal(r.chargeNowCents, 2000);
    assert.equal(r.applyAt, "NOW");
});

// 2. DOWNGRADE: nothing now, it waits for the end of the period.
test("downgrade Team to Starter charges nothing and waits", () => {
    const r = prorate({
        from: { plan: "TEAM", seats: 5 },
        to: { plan: "STARTER", seats: 5 },
        daysLeft: 20,
        daysInPeriod: 30,
    });
    assert.equal(r.chargeNowCents, 0);
    assert.equal(r.applyAt, "PERIOD_END");
});

// 3. ADDING SEATS: Team adds 3 seats with 12 days left (an interview question).
test("Team adds 3 seats with 12 days left charges 360 cents", () => {
    assert.equal(monthlyCost("TEAM", 18), 5900);
    const r = prorate({
        from: { plan: "TEAM", seats: 15 },
        to: { plan: "TEAM", seats: 18 },
        daysLeft: 12,
        daysInPeriod: 30,
    });
    assert.equal(r.creditCents, 2000);
    assert.equal(r.costCents, 2360);
    assert.equal(r.chargeNowCents, 360);
    assert.equal(r.applyAt, "NOW");
});

// 4. REMOVING SEATS: nothing now, it waits.
test("removing seats charges nothing and waits", () => {
    const r = prorate({
        from: { plan: "TEAM", seats: 18 },
        to: { plan: "TEAM", seats: 15 },
        daysLeft: 12,
        daysInPeriod: 30,
    });
    assert.equal(r.chargeNowCents, 0);
    assert.equal(r.applyAt, "PERIOD_END");
});

// 5. FIRST DAY: all 30 days are left, so there is no discount.
test("change on the first day charges the full difference", () => {
    const r = prorate({
        from: { plan: "STARTER", seats: 5 },
        to: { plan: "TEAM", seats: 5 },
        daysLeft: 30,
        daysInPeriod: 30,
    });
    assert.equal(r.chargeNowCents, 3000);
});

// 6. LAST DAY: only 1 day is left. Every part rounds DOWN.
test("change on the last day charges 100 cents", () => {
    const r = prorate({
        from: { plan: "STARTER", seats: 5 },
        to: { plan: "TEAM", seats: 5 },
        daysLeft: 1,
        daysInPeriod: 30,
    });
    assert.equal(r.creditCents, 66);
    assert.equal(r.costCents, 166);
    assert.equal(r.chargeNowCents, 100);
});

// 7. TWO CHANGES in one period.
test("two changes in one period add up", () => {
    const first = prorate({
        from: { plan: "STARTER", seats: 5 },
        to: { plan: "TEAM", seats: 15 },
        daysLeft: 20,
        daysInPeriod: 30,
    });
    const second = prorate({
        from: { plan: "TEAM", seats: 15 },
        to: { plan: "TEAM", seats: 17 },
        daysLeft: 10,
        daysInPeriod: 30,
    });
    assert.equal(first.chargeNowCents, 2000);
    assert.equal(second.chargeNowCents, 200);
    assert.equal(first.chargeNowCents + second.chargeNowCents, 2200);
});

// 8. BUSINESS plan with extra seats (200 cents each).
test("Business adds 2 extra seats with 15 days left charges 200 cents", () => {
    const r = prorate({
        from: { plan: "BUSINESS", seats: 40 },
        to: { plan: "BUSINESS", seats: 42 },
        daysLeft: 15,
        daysInPeriod: 30,
    });
    assert.equal(r.creditCents, 6000);
    assert.equal(r.costCents, 6200);
    assert.equal(r.chargeNowCents, 200);
});

// 9. LIMITS: Starter cannot have extra seats, and bad days are refused.
test("Starter cannot have a sixth seat, and bad days are refused", () => {
    assert.throws(() => monthlyCost("STARTER", 6));
    assert.throws(() =>
        prorate({
            from: { plan: "STARTER", seats: 5 },
            to: { plan: "TEAM", seats: 5 },
            daysLeft: 31,
            daysInPeriod: 30,
        })
    );
});
// All money is in cents (whole numbers), never naira or dollars with decimals.

export type PlanName = "STARTER" | "TEAM" | "BUSINESS";

// The plans from the paper. Prices are in cents.
export const PLANS = {
    STARTER: { price: 2000, includedSeats: 5, extraSeat: null },
    TEAM: { price: 5000, includedSeats: 15, extraSeat: 300 },
    BUSINESS: { price: 12000, includedSeats: 40, extraSeat: 200 },
} as const;

// What a full month costs for a plan and a number of seats
export function monthlyCost(plan: PlanName, seats: number): number {
    const p = PLANS[plan];
    if (!Number.isInteger(seats) || seats < 1) {
        throw new Error("Seats must be a whole number of at least 1");
    }
    if (seats <= p.includedSeats) {
        return p.price;
    }
    // More seats than the plan includes
    if (p.extraSeat === null) {
        throw new Error("This plan does not allow extra seats");
    }
    return p.price + (seats - p.includedSeats) * p.extraSeat;
}

export type Change = {
    from: { plan: PlanName; seats: number };
    to: { plan: PlanName; seats: number };
    daysLeft: number; // days left in the period, counting today
    daysInPeriod: number; // for example 30
};

export type Result = {
    creditCents: number; // value of the unused old plan
    costCents: number; // cost of the new plan for the days left
    chargeNowCents: number; // what the customer pays today
    applyAt: "NOW" | "PERIOD_END";
};

// ROUNDING RULE: every part is rounded DOWN (Math.floor).
// UPGRADE: charge now = new cost for the days left minus the credit.
// DOWNGRADE (including removing seats): nothing is charged or refunded now.
// It takes effect at the end of the period.
export function prorate(change: Change): Result {
    const { from, to, daysLeft, daysInPeriod } = change;

    if (!Number.isInteger(daysInPeriod) || daysInPeriod < 1) {
        throw new Error("daysInPeriod must be a whole number of at least 1");
    }
    if (!Number.isInteger(daysLeft) || daysLeft < 0 || daysLeft > daysInPeriod) {
        throw new Error("daysLeft must be between 0 and daysInPeriod");
    }

    const oldMonthly = monthlyCost(from.plan, from.seats);
    const newMonthly = monthlyCost(to.plan, to.seats);

    const creditCents = Math.floor((oldMonthly * daysLeft) / daysInPeriod);
    const costCents = Math.floor((newMonthly * daysLeft) / daysInPeriod);

    // Same price or cheaper: wait until the period ends
    if (newMonthly <= oldMonthly) {
        return { creditCents, costCents, chargeNowCents: 0, applyAt: "PERIOD_END" };
    }

    return {
        creditCents,
        costCents,
        chargeNowCents: Math.max(0, costCents - creditCents),
        applyAt: "NOW",
    };
}
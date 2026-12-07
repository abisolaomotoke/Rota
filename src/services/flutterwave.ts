// ADAPTER: the only file that knows how Flutterwave talks.
// Everything else in Rota works in whole cents.

const BASE = "https://api.flutterwave.com/v3";

function authHeaders() {
    return {
        Authorization: `Bearer ${process.env.FLW_SECRET_KEY}`,
        "Content-Type": "application/json",
    };
}

// Flutterwave wants amounts like 20.00. We only convert at this edge.
function centsToUnits(cents: number) {
    return Number((cents / 100).toFixed(2));
}

function unitsToCents(units: number) {
    return Math.round(units * 100);
}

export type CheckoutInput = {
    txRef: string;
    amountCents: number;
    currency: string;
    email: string;
    name: string;
};

// Ask Flutterwave for a payment page link
export async function createCheckout(input: CheckoutInput) {
    const res = await fetch(`${BASE}/payments`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
            tx_ref: input.txRef,
            amount: centsToUnits(input.amountCents),
            currency: input.currency,
            redirect_url:
                process.env.PAYMENT_REDIRECT_URL ?? "https://example.com/payment-complete",
            customer: { email: input.email, name: input.name },
            customizations: { title: "Rota subscription" },
        }),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || data.status !== "success" || !data.data?.link) {
        throw new Error("Could not start checkout");
    }
    return { link: data.data.link as string };
}

export type VerifiedPayment = {
    status: string;
    amountCents: number;
    currency: string;
    txRef: string;
};

// Ask Flutterwave directly if a payment is real
export async function verifyByReference(txRef: string): Promise<VerifiedPayment | null> {
    const res = await fetch(
        `${BASE}/transactions/verify_by_reference?tx_ref=${encodeURIComponent(txRef)}`,
        { headers: authHeaders() }
    );
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || data.status !== "success" || !data.data) {
        return null;
    }
    return {
        status: String(data.data.status),
        amountCents: unitsToCents(Number(data.data.amount)),
        currency: String(data.data.currency),
        txRef: String(data.data.tx_ref),
    };
}
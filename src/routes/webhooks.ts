import { Router } from "express";
import crypto from "node:crypto";
import { prisma } from "../lib/db.js";
import { webhookQueue } from "../lib/queue.js";
import { rateLimit } from "../middleware/rateLimit.js";

const router = Router();

// Compare two strings in a way that cannot leak how much matched
function sameSecret(a: string, b: string) {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

router.post("/webhooks/flutterwave", rateLimit("webhook", 120, 60), async (req, res) => {
    // 1. Check the secret hash header. Not Flutterwave? Refuse.
    const header = req.header("verif-hash");
    const secret = process.env.FLW_SECRET_HASH;
    if (!secret || !header || !sameSecret(header, secret)) {
        return res.status(401).json({ error: "Invalid signature" });
    }

    // 2. Read the event
    const body = req.body ?? {};
    const eventType = String(body.event ?? body["event.type"] ?? "unknown");
    const txRef: string | undefined = body.data?.tx_ref;
    const transactionId = body.data?.id;
    if (!txRef || transactionId === undefined) {
        // Nothing for us to do. Say OK so Flutterwave stops retrying.
        return res.sendStatus(200);
    }
    const eventKey = `${eventType}:${transactionId}`;

    // 3. Remember the event. A repeated event hits the unique key.
    let alreadySeen = false;
    try {
        await prisma.webhookEvent.create({
            data: { eventKey, eventType, txRef },
        });
    } catch (e) {
        if ((e as { code?: string }).code === "P2002") {
            alreadySeen = true;
        } else {
            throw e;
        }
    }

    // 4. If we have seen it AND finished it, ignore it
    if (alreadySeen) {
        const old = await prisma.webhookEvent.findUnique({ where: { eventKey } });
        if (old?.processedAt) {
            return res.sendStatus(200);
        }
    }

    // 5. Put the job in the queue. The same jobId is never added twice.
    // BullMQ job ids cannot contain ":", so we swap it for "-"
    const jobId = eventKey.replace(/:/g, "-");
    await webhookQueue.add("handle", { eventKey, txRef }, { jobId });

    // 6. Answer quickly. The worker does the real work.
    res.sendStatus(200);
});

export default router;
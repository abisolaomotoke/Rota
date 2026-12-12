import { Worker } from "bullmq";
import { queueConnection } from "../lib/queue.js";
import { renewalQueue } from "../lib/renewalQueue.js";
import { processRenewals } from "../services/renewals.js";

export function startRenewalWorker() {
    // The worker: runs processRenewals for every job in the "renewals" queue.
    // concurrency 1 means two runs never overlap.
    const worker = new Worker(
        "renewals",
        async () => {
            const result = await processRenewals();
            return `past due: ${result.pastDue}, restricted: ${result.restricted}`;
        },
        { connection: queueConnection, concurrency: 1 }
    );

    worker.on("completed", (job, result) => {
        console.log(`renewal job ${job.id} finished: ${result}`);
    });
    worker.on("failed", (job, err) => {
        console.error(
            `renewal job ${job?.id} failed (attempt ${job?.attemptsMade}):`,
            err.message
        );
    });

    // The schedule: every day at 03:00 Lagos time.
    // upsert means the same scheduler id updates itself, it is never doubled.
    renewalQueue
        .upsertJobScheduler(
            "daily-renewals",
            { pattern: "0 0 3 * * *", tz: "Africa/Lagos" },
            { name: "run", data: {} }
        )
        .catch((err) => console.error("could not set the renewal schedule:", err));

    // Also run once when the server starts, so a restart never skips a day.
    // It is safe to run twice: processRenewals only changes what is still due.
    renewalQueue
        .add("run-on-start", {})
        .catch((err) => console.error("could not queue the startup renewal run:", err));

    return worker;
}
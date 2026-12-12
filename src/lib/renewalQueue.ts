import { Queue } from "bullmq";
import { queueConnection } from "./queue.js";

// The line where renewal jobs wait. Same retry rule as the other queues.
export const renewalQueue = new Queue("renewals", {
    connection: queueConnection,
    defaultJobOptions: {
        attempts: 5, // try up to 5 times
        backoff: { type: "exponential", delay: 1000 }, // wait 1s, 2s, 4s, 8s...
        removeOnComplete: 100,
        removeOnFail: false, // a job that fails 5 times stays in the failed list
    },
});
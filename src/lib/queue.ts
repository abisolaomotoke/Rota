import "dotenv/config";
import { Queue } from "bullmq";

if (!process.env.REDIS_URL) {
    throw new Error("REDIS_URL is missing in .env");
}

// How BullMQ connects to Redis.
// maxRetriesPerRequest must be null for workers.
const url = new URL(process.env.REDIS_URL);
export const queueConnection = {
    host: url.hostname,
    port: Number(url.port) || 6379,
    password: url.password || undefined,
    maxRetriesPerRequest: null,
};

// The line where payment webhooks wait to be handled
export const webhookQueue = new Queue("flutterwave-webhooks", {
    connection: queueConnection,
    defaultJobOptions: {
        attempts: 5, // try up to 5 times
        backoff: { type: "exponential", delay: 1000 }, // wait 1s, 2s, 4s, 8s...
        removeOnComplete: 1000, // keep the last 1000 finished jobs
        removeOnFail: false, // a job that fails 5 times stays in the failed list
    },
});

// The line where push notifications wait to be sent
export const notificationQueue = new Queue("notifications", {
    connection: queueConnection,
    defaultJobOptions: {
        attempts: 5, // try up to 5 times
        backoff: { type: "exponential", delay: 1000 }, // wait 1s, 2s, 4s, 8s...
        removeOnComplete: 1000,
        removeOnFail: false, // a job that fails 5 times stays in the failed list
    },
});
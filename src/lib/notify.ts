import { notificationQueue } from "./queue.js";
import type { NotificationJob } from "../workers/notifications.js";

// Other code calls this. It only adds a job. It never sends anything itself.
export async function queueNotification(job: NotificationJob) {
    await notificationQueue.add("send", job);
}
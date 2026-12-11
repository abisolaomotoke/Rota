import { Worker } from "bullmq";
import { prisma } from "../lib/db.js";
import { queueConnection, notificationQueue } from "../lib/queue.js";

export type NotificationType = "SHIFT_CHANGE" | "SWAP" | "BILLING";

export type NotificationJob = {
    userId: string;
    type: NotificationType;
    title: string;
    body: string;
    // Used by the app to open the right screen, for example { screen: "shift", id: "abc" }
    data?: Record<string, string>;
    // Urgent notifications ignore quiet hours
    urgent?: boolean;
};

const EXPO_URL = "https://exp.host/--/api/v2/push/send";

// Minutes since midnight, in the user's own time zone
export function minutesNow(timeZone: string, at = new Date()) {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    }).formatToParts(at);
    const hour = Number(parts.find((p) => p.type === "hour")?.value) % 24;
    const minute = Number(parts.find((p) => p.type === "minute")?.value);
    return hour * 60 + minute;
}

function toMinutes(hhmm: string) {
    const [h, m] = hhmm.split(":").map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
}

// Handles the overnight case, for example 22:00 to 06:00
export function isQuietNow(start: string, end: string, nowMinutes: number) {
    const s = toMinutes(start);
    const e = toMinutes(end);
    if (s === e) return false;
    if (s < e) return nowMinutes >= s && nowMinutes < e;
    return nowMinutes >= s || nowMinutes < e;
}

function msUntilQuietEnds(end: string, nowMinutes: number) {
    const minutes = (toMinutes(end) - nowMinutes + 1440) % 1440;
    // One extra minute, so the job never wakes up just before quiet hours end
    return (minutes + 1) * 60 * 1000;
}

const toggleFor = {
    SHIFT_CHANGE: "notifyShiftChanges",
    SWAP: "notifySwaps",
    BILLING: "notifyBilling",
} as const;

export async function handleNotification(job: NotificationJob) {
    // A user who never opened settings has no row. Defaults apply.
    const settings = await prisma.userSettings.findUnique({
        where: { userId: job.userId },
    });
    const timeZone = settings?.timeZone ?? "Africa/Lagos";
    const quietStart = settings?.quietStart ?? "22:00";
    const quietEnd = settings?.quietEnd ?? "06:00";

    // 1. Did the user turn this type off?
    const allowed = settings ? settings[toggleFor[job.type]] : true;
    if (!allowed) return "type-turned-off";

    // 2. Quiet hours: put the job back in the queue for when they end
    if (!job.urgent) {
        const now = minutesNow(timeZone);
        if (isQuietNow(quietStart, quietEnd, now)) {
            await notificationQueue.add("send", job, {
                delay: msUntilQuietEnds(quietEnd, now),
            });
            return "delayed-quiet-hours";
        }
    }

    // 3. Find every phone this user is logged in on
    const devices = await prisma.deviceToken.findMany({
        where: { userId: job.userId },
    });
    if (devices.length === 0) return "no-devices";

    // 4. Send to Expo
    const res = await fetch(EXPO_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(
            devices.map((d) => ({
                to: d.pushToken,
                title: job.title,
                body: job.body,
                data: job.data ?? {},
                sound: "default",
            }))
        ),
    });

    // Expo is down or slow: throw, so BullMQ retries with a growing delay
    if (!res.ok) {
        throw new Error(`Expo push failed with status ${res.status}`);
    }

    const json: any = await res.json();
    const tickets: any[] = json.data ?? [];

    // 5. Delete tokens that Expo says are no longer valid
    const deadIds: string[] = [];
    tickets.forEach((ticket, i) => {
        if (
            ticket.status === "error" &&
            ticket.details?.error === "DeviceNotRegistered" &&
            devices[i]
        ) {
            deadIds.push(devices[i]!.id);
        }
    });
    if (deadIds.length > 0) {
        await prisma.deviceToken.deleteMany({ where: { id: { in: deadIds } } });
    }

    return `sent:${devices.length - deadIds.length}`;
}

export function startNotificationWorker() {
    const worker = new Worker(
        "notifications",
        async (job) => handleNotification(job.data as NotificationJob),
        { connection: queueConnection, concurrency: 5 }
    );

    worker.on("completed", (job, result) => {
        console.log(`notification job ${job.id} finished: ${result}`);
    });
    worker.on("failed", (job, err) => {
        console.error(
            `notification job ${job?.id} failed (attempt ${job?.attemptsMade}):`,
            err.message
        );
    });

    return worker;
}
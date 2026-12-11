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

export function msUntilQuietEnds(end: string, nowMinutes: number) {
    const minutes = (toMinutes(end) - nowMinutes + 1440) % 1440;
    // One extra minute, so the job never wakes up just before quiet hours end
    return (minutes + 1) * 60 * 1000;
}
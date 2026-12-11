import { test, before } from "node:test";
import assert from "node:assert/strict";

const BASE = "http://localhost:3000";
const unique = Date.now();

async function api(path: string, method: string, token?: string, body?: unknown) {
    const res = await fetch(BASE + path, {
        method,
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data: any = await res.json().catch(() => ({}));
    return { status: res.status, data };
}

let token = "";

before(async () => {
    const { data } = await api("/auth/signup", "POST", undefined, {
        name: "settingsuser",
        email: `settingsuser-${unique}@test.com`,
        password: "password123",
    });
    token = data.token as string;
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a new user gets the default settings", async () => {
    const res = await api("/settings", "GET", token);
    assert.equal(res.status, 200);
    assert.equal(res.data.timeZone, "Africa/Lagos");
    assert.equal(res.data.quietStart, "22:00");
    assert.equal(res.data.quietEnd, "06:00");
    assert.equal(res.data.notifyShiftChanges, true);
    assert.equal(res.data.language, "en");
    assert.equal(res.data.theme, "system");
});

test("a PATCH changes one setting", async () => {
    const patch = await api("/settings", "PATCH", token, { theme: "dark" });
    assert.equal(patch.status, 200);
    assert.equal(patch.data.theme, "dark");

    const get = await api("/settings", "GET", token);
    assert.equal(get.data.theme, "dark");
    assert.equal(get.data.language, "en");
});

test("a PATCH changes only the timestamp of the setting that changed", async () => {
    const before = await api("/settings", "GET", token);
    await wait(50);

    const patch = await api("/settings", "PATCH", token, { theme: "light" });
    assert.equal(patch.status, 200);

    const themeBefore = new Date(before.data.themeUpdatedAt).getTime();
    const themeAfter = new Date(patch.data.themeUpdatedAt).getTime();
    assert.ok(themeAfter > themeBefore);

    assert.equal(patch.data.languageUpdatedAt, before.data.languageUpdatedAt);
    assert.equal(patch.data.timeZoneUpdatedAt, before.data.timeZoneUpdatedAt);
    assert.equal(patch.data.quietHoursUpdatedAt, before.data.quietHoursUpdatedAt);
    assert.equal(patch.data.notificationsUpdatedAt, before.data.notificationsUpdatedAt);
});

test("bad values and empty bodies get 400", async () => {
    const badTheme = await api("/settings", "PATCH", token, { theme: "pink" });
    assert.equal(badTheme.status, 400);

    const badZone = await api("/settings", "PATCH", token, { timeZone: "Mars/Base" });
    assert.equal(badZone.status, 400);

    const badTime = await api("/settings", "PATCH", token, { quietStart: "25:99" });
    assert.equal(badTime.status, 400);

    const empty = await api("/settings", "PATCH", token, {});
    assert.equal(empty.status, 400);
});

test("a request with no login gets 401", async () => {
    const get = await api("/settings", "GET");
    assert.equal(get.status, 401);

    const patch = await api("/settings", "PATCH", undefined, { theme: "dark" });
    assert.equal(patch.status, 401);
});
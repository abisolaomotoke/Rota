import { test } from "node:test";
import assert from "node:assert/strict";

const BASE = "http://localhost:3000";

test("/health answers 200 without a login", async () => {
    const res = await fetch(`${BASE}/health`);
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.equal(body.status, "ok");
});

test("every response has an X-Request-Id", async () => {
    const res = await fetch(`${BASE}/health`);
    const id = res.headers.get("x-request-id");
    assert.ok(id);
    assert.ok(id.length >= 32);
});

test("two requests get different ids", async () => {
    const a = await fetch(`${BASE}/health`);
    const b = await fetch(`${BASE}/health`);
    assert.notEqual(a.headers.get("x-request-id"), b.headers.get("x-request-id"));
});

test("a refused request (401) still gets an id", async () => {
    const res = await fetch(`${BASE}/me`);
    assert.equal(res.status, 401);
    assert.ok(res.headers.get("x-request-id"));
});
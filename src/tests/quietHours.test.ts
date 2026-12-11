import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isQuietNow, minutesNow, msUntilQuietEnds } from "../lib/quietHours.js";

const m = (h: number, min = 0) => h * 60 + min;

describe("isQuietNow overnight (22:00 to 06:00)", () => {
    it("is quiet at 23:00", () => {
        assert.equal(isQuietNow("22:00", "06:00", m(23)), true);
    });
    it("is quiet at 02:00", () => {
        assert.equal(isQuietNow("22:00", "06:00", m(2)), true);
    });
    it("is quiet exactly at 22:00", () => {
        assert.equal(isQuietNow("22:00", "06:00", m(22)), true);
    });
    it("is not quiet at 21:59", () => {
        assert.equal(isQuietNow("22:00", "06:00", m(21, 59)), false);
    });
    it("is not quiet exactly at 06:00", () => {
        assert.equal(isQuietNow("22:00", "06:00", m(6)), false);
    });
    it("is not quiet at noon", () => {
        assert.equal(isQuietNow("22:00", "06:00", m(12)), false);
    });
});

describe("isQuietNow same day (13:00 to 15:00)", () => {
    it("is quiet at 14:00", () => {
        assert.equal(isQuietNow("13:00", "15:00", m(14)), true);
    });
    it("is not quiet at 15:00", () => {
        assert.equal(isQuietNow("13:00", "15:00", m(15)), false);
    });
});

describe("start equals end", () => {
    it("is never quiet", () => {
        assert.equal(isQuietNow("08:00", "08:00", m(8)), false);
    });
});

describe("minutesNow uses the user's time zone", () => {
    const at = new Date("2026-01-01T22:30:00Z");
    it("Lagos is UTC+1", () => {
        assert.equal(minutesNow("Africa/Lagos", at), m(23, 30));
    });
    it("New York is UTC-5 in January", () => {
        assert.equal(minutesNow("America/New_York", at), m(17, 30));
    });
});

describe("msUntilQuietEnds", () => {
    it("at 23:00, waits 7 hours plus 1 minute", () => {
        assert.equal(msUntilQuietEnds("06:00", m(23)), (7 * 60 + 1) * 60 * 1000);
    });
    it("at 02:00, waits 4 hours plus 1 minute", () => {
        assert.equal(msUntilQuietEnds("06:00", m(2)), (4 * 60 + 1) * 60 * 1000);
    });
});
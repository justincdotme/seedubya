import { describe, expect, it } from "vitest";
import { formatAgo, formatTime } from "../../../src/client/clock";

const NOW = Date.UTC(2026, 10, 28, 10, 0, 0); // Sat 28 Nov 2026, 10:00 UTC
const MIN = 60_000;
const at = { now: NOW, utc: true };

describe("formatTime", () => {
  it.each([
    { name: "same day shows the clock", ts: NOW - 48 * MIN, want: "09:12" },
    { name: "previous day", ts: Date.UTC(2026, 10, 27, 23, 59), want: "yesterday" },
    { name: "within the week shows the weekday", ts: Date.UTC(2026, 10, 23, 9, 0), want: "Mon" },
    { name: "older shows day and month", ts: Date.UTC(2026, 10, 21, 9, 0), want: "21 Nov" },
  ])("$name", ({ ts, want }) => {
    expect(formatTime(ts, at)).toBe(want);
  });
});

describe("formatAgo", () => {
  it.each([
    { name: "never active", ts: null, want: "never active" },
    { name: "under a minute", ts: NOW - 20_000, want: "just now" },
    { name: "minutes", ts: NOW - 12 * MIN, want: "12 min ago" },
    { name: "hours", ts: NOW - 120 * MIN, want: "2 h ago" },
    { name: "days", ts: NOW - 3 * 24 * 60 * MIN, want: "3 d ago" },
    { name: "a future timestamp from clock skew reads as now", ts: NOW + 5 * MIN, want: "just now" },
  ])("$name", ({ ts, want }) => {
    expect(formatAgo(ts, NOW)).toBe(want);
  });
});

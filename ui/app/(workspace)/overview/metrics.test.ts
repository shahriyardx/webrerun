import { describe, expect, it } from "vitest";
import { change, dailyBuckets, share } from "./metrics";

describe("overview comparisons", () => {
  it("calculates relative changes when a baseline exists", () => {
    expect(change(125, 100)).toBe(25);
    expect(change(0, 4)).toBe(-100);
  });

  it("leaves a missing baseline undefined", () => {
    expect(change(8, 0)).toBeNull();
    expect(change(null, 4)).toBeNull();
    expect(share(0, 0)).toBeNull();
  });

  it("measures error-rate changes in percentage points", () => {
    expect(change(share(6, 200), share(4, 200), "points")).toBe(1);
    expect(change(share(2, 200), share(0, 200), "points")).toBe(1);
  });
});

describe("daily activity buckets", () => {
  const hour = 3_600_000;
  const from = Date.UTC(2026, 11, 1);

  it("groups a 7-day hourly series into 7 UTC days and sums errors", () => {
    const hourly = Array.from({ length: 7 * 24 }, (_, index) => ({
      hour: from + index * hour, sessions: 2, error_sessions: index % 24 === 5 ? 1 : 0,
    }));
    const days = dailyBuckets(hourly);
    expect(days).toHaveLength(7);
    expect(days[0]).toEqual({ hour: from, sessions: 48, error_sessions: 1, hours: 24 });
    expect(days[6].hour).toBe(Date.UTC(2026, 11, 7));
    expect(days.reduce((sum, day) => sum + day.error_sessions, 0)).toBe(7);
  });

  it("keeps partial UTC days at both ends of a rolling range", () => {
    const start = Date.UTC(2026, 11, 1, 14);
    const hourly = Array.from({ length: 7 * 24 + 1 }, (_, index) => ({ hour: start + index * hour, sessions: 1, error_sessions: 0 }));
    const days = dailyBuckets(hourly);
    expect(days).toHaveLength(8);
    expect(days.map((day) => day.hours)).toEqual([10, 24, 24, 24, 24, 24, 24, 15]);
    expect(days.reduce((sum, day) => sum + day.sessions, 0)).toBe(hourly.length);
  });
});

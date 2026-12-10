import { describe, expect, it } from "vitest";
import { change, share } from "./metrics";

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

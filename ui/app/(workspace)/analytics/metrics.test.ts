import { expect, test } from "vitest";

import { COLS, ROWS, funnelSummary, hotSpots, percent } from "./metrics";

test("funnel summary picks the step with the highest drop rate", () => {
  const steps = [
    { path: "/a", reached: 100, dropped: 40, replays: [] },
    { path: "/b", reached: 60, dropped: 45, replays: [] },
    { path: "/c", reached: 15, dropped: 0, replays: [] },
  ];
  expect(funnelSummary(steps)).toEqual({ entered: 100, completed: 15, worst: 1 });
  expect(funnelSummary(steps.map((s) => ({ ...s, dropped: 0 }))).worst).toBe(-1);
  expect(percent(15, 100)).toBe("15.0");
  expect(percent(1, 3)).toBe("33.3");
  expect(percent(1, 0)).toBe("0.0");
});

test("hot spots merge neighbouring cells and rank areas by clicks", () => {
  const grid = Array.from({ length: ROWS }, () => Array<number>(COLS).fill(0));
  grid[10][18] = 6; grid[10][19] = 2; grid[11][18] = 2; // bottom right, 10 clicks
  grid[0][0] = 3; // top left
  grid[5][9] = 4; grid[5][11] = 1; // centre: not neighbours, two spots
  const spots = hotSpots(grid);
  expect(spots.map(({ name, clicks }) => [name, clicks])).toEqual([
    ["Bottom right", 10], ["Centre", 4], ["Top left", 3], ["Centre", 1],
  ]);
  expect(spots[2]).toMatchObject({ x: 2.5, y: 100 / 24 });
});

// Shapes of GET /api/analytics/funnel and /api/analytics/click-map, and what the page derives from them.
export type FunnelStep = { path: string; reached: number; dropped: number; replays: string[] };
export type ClickMap = { grid: number[][]; clicks: number; sessions: number; sample: number };
export type Spot = { name: string; clicks: number; x: number; y: number };

export const COLS = 20, ROWS = 12;

const decimal = new Intl.NumberFormat("en", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const integer = new Intl.NumberFormat("en");
/** "56.5" / "100.0" — a share as a percentage number, without the sign. */
export const percent = (part: number, whole: number) => decimal.format(whole ? (100 * part) / whole : 0);

/** Entered, completed, and the index of the step with the highest drop rate (-1 when nobody left). */
export function funnelSummary(steps: FunnelStep[]) {
  let worst = -1;
  steps.slice(0, -1).forEach((step, i) => {
    if (step.dropped && (worst < 0 || step.dropped / step.reached > steps[worst].dropped / steps[worst].reached)) worst = i;
  });
  return { entered: steps[0]?.reached ?? 0, completed: steps.at(-1)?.reached ?? 0, worst };
}

/**
 * Busiest areas of the 20 x 12 grid: each busiest unclaimed cell absorbs its unclaimed
 * neighbours. x / y are the click-weighted centre in percent of the viewport.
 */
export function hotSpots(grid: number[][], limit = 5): Spot[] {
  const cells = grid.flatMap((row, r) => row.map((v, c) => ({ r, c, v }))).filter(({ v }) => v > 0).sort((a, b) => b.v - a.v);
  const taken = new Set<(typeof cells)[number]>();
  const spots: Spot[] = [];
  for (const seed of cells) {
    if (taken.has(seed)) continue;
    let clicks = 0, sx = 0, sy = 0;
    for (const cell of cells) {
      if (taken.has(cell) || Math.abs(cell.r - seed.r) > 1 || Math.abs(cell.c - seed.c) > 1) continue;
      taken.add(cell);
      clicks += cell.v;
      sx += cell.v * (cell.c + 0.5);
      sy += cell.v * (cell.r + 0.5);
    }
    const x = (100 * sx) / clicks / COLS, y = (100 * sy) / clicks / ROWS;
    spots.push({ name: areaName(x, y), clicks, x, y });
  }
  return spots.sort((a, b) => b.clicks - a.clicks).slice(0, limit);
}

function areaName(x: number, y: number) {
  const row = ["Top", "Middle", "Bottom"][Math.min(2, Math.floor(y / (100 / 3)))];
  const column = ["left", "centre", "right"][Math.min(2, Math.floor(x / (100 / 3)))];
  return row === "Middle" && column === "centre" ? "Centre" : row + " " + column;
}

/** Blue → green → yellow → orange → red, for t in 0..1. */
export function heatColor(t: number) {
  const stops = [[59, 130, 246], [34, 197, 94], [250, 204, 21], [249, 115, 22], [239, 68, 68]];
  const x = Math.min(0.999, Math.max(0, t)) * (stops.length - 1), i = Math.floor(x), f = x - i;
  return stops[i].map((c, k) => Math.round(c + (stops[i + 1][k] - c) * f));
}

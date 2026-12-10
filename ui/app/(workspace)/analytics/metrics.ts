import { sessionQuery } from "@/lib/filters";

// Shapes of GET /api/analytics/funnel and /api/analytics/click-map, and what the page derives from them.
export type FunnelStep = { path: string; reached: number; dropped: number; replays: string[] };
export type ClickKind = "click" | "rage_click" | "dead_click";
/** Recorded clicks of one kind at one spot; x and y are fractions of the page width and height. */
export type ClickPoint = { kind: ClickKind; x: number; y: number; n: number };
export type ClickElement = { text: string; selector: string; tag: string; clicks: number; rage: number; dead: number };
export type ClickMap = {
  clicks: number; sessions: number; rage: number; dead: number;
  points: ClickPoint[]; elements: ClickElement[];
  /** The session and click time the page picture is rebuilt from. */
  snapshot?: { session: string; ts: number };
};

const decimal = new Intl.NumberFormat("en", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const integer = new Intl.NumberFormat("en");
// Lives here, not in the client controls, so server components can read the labels.
export const DAY_LABELS: Record<string, string> = { "1": "Last 24 hours", "7": "Last 7 days", "30": "Last 30 days" };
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

/** Sessions where this element was clicked on this page, or "" when the element has nothing to match. */
export function clickedElementLink(filters: { project: string; from?: string }, path: string, element: ClickElement) {
  const value = element.selector || element.text;
  if (!value) return "";
  const q = { m: "all", c: [{ f: "clicked_element", o: "is", v: value }, { f: "url", o: "contains", v: path }] };
  return "/sessions?" + sessionQuery({ ...filters, q: JSON.stringify(q) });
}

/** Replay offset just before the snapshot click, so the picture shows the page as it was clicked. */
export function pictureTime(start: number, ts: number, total: number) {
  return Math.min(total, Math.max(0, ts - start - 1));
}

/** Blue → green → yellow → orange → red, for t in 0..1. */
export function heatColor(t: number) {
  const stops = [[59, 130, 246], [34, 197, 94], [250, 204, 21], [249, 115, 22], [239, 68, 68]];
  const x = Math.min(0.999, Math.max(0, t)) * (stops.length - 1), i = Math.floor(x), f = x - i;
  return stops[i].map((c, k) => Math.round(c + (stops[i + 1][k] - c) * f));
}

import type { SessionFilters } from "./filters";
import type { PageView } from "./models";
import { fromFlat, isGroup, type Group } from "./query";

/** A "Visited URL" search, so a replay can open where that page was visited. */
export type Visit = { o: "contains" | "is" | "starts_with"; v: string };
const ops = new Set(["contains", "is", "starts_with"]);

function find(group: Group): Visit | null {
  if (group.not) return null;
  for (const node of group.c) {
    const found = isGroup(node) ? find(node) : node.f === "url" && ops.has(node.o) && typeof node.v === "string" && node.v.trim()
      ? { o: node.o as Visit["o"], v: node.v.trim() } : null;
    if (found) return found;
  }
  return null;
}

/** The first positive Visited URL condition of a session search, if any. */
export function visitFromFilters(filters: SessionFilters): Visit | null {
  const { group } = fromFlat(filters);
  return group ? find(group) : null;
}

export const visitParam = (visit: Visit) => visit.o + ":" + visit.v;

export function parseVisit(raw: string | null): Visit | null {
  const at = raw?.indexOf(":") ?? -1;
  if (!raw || at < 0) return null;
  const o = raw.slice(0, at), v = raw.slice(at + 1).trim();
  return ops.has(o) && v ? { o: o as Visit["o"], v } : null;
}

function path(url: string) {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/** Same rules as the url field in internal/api/query.go: contains looks at the whole URL, ignoring case; is and starts_with at the path. */
export function visitMatches(visit: Visit, url: string) {
  if (visit.o === "contains") return url.toLowerCase().includes(visit.v.toLowerCase());
  return visit.o === "is" ? path(url) === visit.v : path(url).startsWith(visit.v);
}

/** Milliseconds into the recording of the first matching page visit, or null. */
export function visitOffset(visit: Visit, pages: PageView[], start: number): number | null {
  const first = [...pages].sort((a, b) => a.ts - b.ts).find((page) => visitMatches(visit, page.url));
  return first ? Math.max(0, first.ts - start) : null;
}

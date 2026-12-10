import type Player from "rrweb-player";

export type Events = ConstructorParameters<typeof Player>[0]["props"]["events"];

/** Recorded rrweb events in time order, starting at the first full snapshot; [] when there is none. */
export function replayEvents(value: unknown): Events {
  if (!Array.isArray(value)) return [];
  const sorted = value.filter((event) => event && typeof event === "object" &&
    Number.isFinite(event.timestamp) && Number.isInteger(event.type) &&
    event.type >= 0 && event.type <= 6 && "data" in event)
    .sort((a, b) => a.timestamp - b.timestamp) as Events;
  const start = sorted.findIndex((event) => event.type === 2);
  if (start < 0) return [];
  let beginning = start;
  while (beginning > 0 && [0, 1, 4].includes(sorted[beginning - 1].type)) beginning--;
  return sorted.slice(beginning);
}

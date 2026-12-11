export function share(part: number, total: number) {
  return total > 0 ? part / total * 100 : null;
}

export function change(current: number | null, previous: number | null, unit: "percent" | "points" = "percent") {
  if (current === null || previous === null) return null;
  return unit === "points" ? current - previous : share(current - previous, previous);
}

export type ActivityHour = { hour: number; sessions: number; error_sessions: number };
export type ActivityBucket = ActivityHour & { hours: number };

const dayMS = 86_400_000;

// The API returns every UTC hour of a rolling range, so grouping by UTC day yields
// one bucket per calendar day in the header's range; the first and last are usually partial.
export function dailyBuckets(hourly: ActivityHour[]): ActivityBucket[] {
  const days = new Map<number, ActivityBucket>();
  for (const { hour, sessions, error_sessions } of hourly) {
    const day = hour - hour % dayMS;
    const bucket = days.get(day) ?? { hour: day, sessions: 0, error_sessions: 0, hours: 0 };
    bucket.sessions += sessions;
    bucket.error_sessions += error_sessions;
    bucket.hours++;
    days.set(day, bucket);
  }
  return [...days.values()];
}

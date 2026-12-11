const date = new Intl.DateTimeFormat("en", {
  month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  timeZone: "UTC",
});

export function dateTime(value: number) {
  return date.format(value) + " UTC";
}

export function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return seconds + "s";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + "m " + (seconds % 60) + "s";
  return Math.floor(minutes / 60) + "h " + (minutes % 60) + "m";
}

export function clock(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const two = (value: number) => String(value).padStart(2, "0");
  return two(Math.floor(seconds / 60)) + ":" + two(seconds % 60);
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  const power = Math.min(4, Math.floor(Math.log(bytes) / Math.log(1024)));
  return new Intl.NumberFormat("en", { maximumFractionDigits: 1 }).format(bytes / 1024 ** power) + " " + ["B", "KiB", "MiB", "GiB", "TiB"][power];
}

/** First letter of a name for avatar tiles ("01 · Storefront" → "S"), else its first character. */
export function initial(name: string) {
  return ((name.match(/\p{L}/u) ?? name.trim().match(/\S/))?.[0] ?? "?").toUpperCase();
}

const avatarColors = ["#6366f1", "#10b981", "#f59e0b", "#ef4444", "#0ea5e9", "#ec4899", "#8b5cf6", "#14b8a6"];

/** A stable avatar color for a person, picked from their id, email or name. */
export function avatarColor(key: string) {
  return avatarColors[[...key].reduce((sum, c) => sum + c.charCodeAt(0), 0) % avatarColors.length];
}

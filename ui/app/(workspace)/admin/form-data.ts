import type { Settings } from "@/lib/models";

export const settingFields = [
  { name: "idle_minutes", label: "Idle timeout", min: 1, max: 120, unit: "minutes" },
  { name: "retention_days", label: "Retention", min: 1, max: 3650, unit: "days" },
  { name: "part_minutes", label: "Part length", min: 5, max: 240, unit: "minutes" },
  { name: "part_mb", label: "Part size", min: 1, max: 500, unit: "MB" },
  { name: "session_mb", label: "Session cap", min: 1, max: 5000, unit: "MB" },
] as const;

export function formText(data: FormData, field: string) {
  const value = data.get(field);
  return typeof value === "string" ? value : "";
}

export function readSettings(data: FormData): Settings {
  const result = {} as Settings;
  for (const { name, label, min, max, unit } of settingFields) {
    const value = Number(formText(data, name));
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(label + " must be between " + min + " and " + max + " " + unit + ".");
    }
    result[name] = value;
  }
  return result;
}

export function recorderSnippet(ingest: string, projectKey: string) {
  const url = new URL("/r.js", ingest);
  if (!["http:", "https:"].includes(url.protocol) || !/^[a-f0-9]{24}$/.test(projectKey)) {
    throw new Error("Invalid recorder URL or project key");
  }
  return '<script src="' + url.href + '" data-key="' + projectKey + '" async></script>';
}

export const identifySnippet = 'window.webrerun.identify({ id: "user-123", name: "Jane Doe", email: "jane@example.com" });';

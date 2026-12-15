import { z } from "zod";

import { email, password, required } from "@/lib/form";
import { roleLabels, type Role, type Settings } from "@/lib/models";

export const settingFields = [
  { name: "idle_minutes", label: "Idle timeout", min: 1, max: 120, unit: "minutes" },
  { name: "retention_days", label: "Retention", min: 1, max: 3650, unit: "days" },
  { name: "part_minutes", label: "Part length", min: 5, max: 240, unit: "minutes" },
  { name: "part_mb", label: "Part size", min: 1, max: 500, unit: "MB" },
  { name: "session_mb", label: "Session cap", min: 1, max: 5000, unit: "MB" },
] as const;

const settingRule = (name: (typeof settingFields)[number]["name"]) => {
  const { label, min, max, unit } = settingFields.find((setting) => setting.name === name)!;
  const message = label + " must be between " + min + " and " + max + " " + unit + ".";
  return z.number({ error: message }).int(message).min(min, message).max(max, message);
};

/** Workspace recording limits; number inputs register with valueAsNumber, so an empty box is NaN and fails too. */
export const settingsSchema = z.object({
  idle_minutes: settingRule("idle_minutes"),
  retention_days: settingRule("retention_days"),
  part_minutes: settingRule("part_minutes"),
  part_mb: settingRule("part_mb"),
  session_mb: settingRule("session_mb"),
}) satisfies z.ZodType<Settings>;

export const roleSchema = z.enum(Object.keys(roleLabels) as [Role, ...Role[]], { error: "Select a member role." });
const projectIds = z.array(z.string()).refine((ids) => ids.every((id) => /^[a-f0-9]{12}$/.test(id)), "Choose valid projects.");
/** Owners see every project, so they are sent without explicit grants. */
const ownerSeesAll = <T extends { role: Role; project_ids: string[] }>(access: T) => ({ ...access, project_ids: access.role === "owner" ? [] : access.project_ids });

export const accessSchema = z.object({ role: roleSchema, project_ids: projectIds }).transform(ownerSeesAll);
export type Access = z.output<typeof accessSchema>;

export const memberSchema = z.object({ email, password, role: roleSchema, project_ids: projectIds }).transform(ownerSeesAll);
export type NewMember = z.output<typeof memberSchema>;

export const passwordSchema = z.object({ password });

export const userDeleteSchema = z.object({
  project: required("Choose a project."),
  identity_type: z.enum(["user_id", "email"]),
  identifier: required("Enter a user ID or email.").max(512, "Use at most 512 characters."),
});
export type UserDelete = z.output<typeof userDeleteSchema>;

/** Text typed into a list box: several entries may be pasted at once. */
export const words = (text: string) => text.split(/[\s,]+/).filter(Boolean);

/** An origin exactly as browsers send it: scheme and host (and port), no path. Mirrors Project.Validate on the server. */
export function isOrigin(origin: string) {
  const url = URL.parse(origin);
  return !!url && ["http:", "https:"].includes(url.protocol) && !!url.hostname && !url.username && !url.password &&
    origin.length <= 2048 && origin === url.protocol + "//" + url.host;
}

/** A page path prefix: begins with one slash, no query, fragment or spaces. Mirrors RecordingRules.validate on the server. */
export const isPathPrefix = (path: string) => path.length <= 512 && path.startsWith("/") && !path.startsWith("//") && !/[?#\\\s]/.test(path);

const unique = (items: string[], draft: string) => [...new Set([...items, ...words(draft)])];

/**
 * The project editor. `origin` and `path` are the text still in their boxes: it is checked as you type and saved with
 * the list, so a website typed but not yet added with Enter is not lost.
 */
export const projectSchema = z.object({
  name: required("Enter a project name.").max(128, "Use at most 128 characters."),
  origins: z.array(z.string()),
  origin: z.string().refine((text) => words(text).every(isOrigin), "Use an origin like https://app.example.com, with no path."),
  sample_rate: z.number({ error: "Record rate must be between 0% and 100%." }).min(0, "Record rate must be between 0% and 100%.").max(100, "Record rate must be between 0% and 100%."),
  recording_mode: z.enum(["all", "on_error"]),
  path_prefixes: z.array(z.string()),
  path: z.string().refine((text) => words(text).every(isPathPrefix), "Paths begin with / and have no query or fragment."),
  mask_inputs: z.boolean(),
  network_bodies: z.boolean(),
  other_site_requests: z.boolean(),
  require_identity: z.boolean(),
  require_consent: z.boolean(),
  backend_session_header: z.boolean(),
}).superRefine((project, ctx) => {
  const origins = unique(project.origins, project.origin).length;
  if (!origins) ctx.addIssue({ code: "custom", path: ["origin"], message: "Add at least one website." });
  if (origins > 100) ctx.addIssue({ code: "custom", path: ["origin"], message: "Add at most 100 websites." });
  if (unique(project.path_prefixes, project.path).length > 50) ctx.addIssue({ code: "custom", path: ["path"], message: "Add at most 50 page paths." });
}, { when: () => true }).transform(({ origin, path, ...project }) => ({
  ...project, origins: unique(project.origins, origin), path_prefixes: unique(project.path_prefixes, path),
}));
export type ProjectFields = z.input<typeof projectSchema>;
export type ProjectBody = z.output<typeof projectSchema>;

/** Editor values for a saved project, or the defaults for a new one. */
export function projectFields(project?: Partial<ProjectBody>): ProjectFields {
  return {
    name: project?.name ?? "", origins: project?.origins ?? [], origin: "", sample_rate: project?.sample_rate ?? 100,
    recording_mode: project?.recording_mode ?? "all", path_prefixes: project?.path_prefixes ?? [], path: "",
    mask_inputs: project?.mask_inputs ?? true, network_bodies: project?.network_bodies ?? false,
    other_site_requests: project?.other_site_requests ?? false,
    require_identity: project?.require_identity ?? false, require_consent: project?.require_consent ?? false,
    backend_session_header: project?.backend_session_header ?? false,
  };
}

const MAX_MAP = 4 * 1024 * 1024;
export const sourceMapSchema = z.object({
  script: required("Enter the compiled script URL.").pipe(z.url("Enter a full URL, like https://app.example.com/assets/app.js.")),
  map: z.custom<File | null>(),
  operation: z.enum(["upload", "remove"]),
}).refine((form) => form.operation === "remove" || (form.map instanceof File && form.map.size > 0 && form.map.size <= MAX_MAP),
  { path: ["map"], message: "Choose a source map file up to 4 MiB.", when: () => true });
export type SourceMap = z.output<typeof sourceMapSchema>;

function recorderURL(ingest: string, projectKey: string) {
  const url = new URL("/r.js", ingest);
  if (!["http:", "https:"].includes(url.protocol) || !/^[a-f0-9]{24}$/.test(projectKey)) {
    throw new Error("Invalid recorder URL or project key");
  }
  return url;
}

export function recorderSnippet(ingest: string, projectKey: string) {
  return '<script src="' + recorderURL(ingest, projectKey).href + '" data-key="' + projectKey + '" async></script>';
}

export const npmInstall = "npm i webrerun";

export function npmSnippet(ingest: string, projectKey: string) {
  const host = recorderURL(ingest, projectKey).origin;
  return [
    'import { init, identify } from "webrerun";',
    "",
    'init({ key: "' + projectKey + '", host: "' + host + '" });',
    "",
    "// Optional, after sign-in",
    'identify({ id: "user-123", name: "Jane Doe", email: "jane@example.com" });',
  ].join("\n");
}

export function reactSnippet(ingest: string, projectKey: string) {
  const host = recorderURL(ingest, projectKey).origin;
  return [
    'import { WebRerun } from "webrerun/react";',
    "",
    "// Inside <body>, once. Add user={{ id, name, email }} after sign-in.",
    '<WebRerun projectKey="' + projectKey + '" host="' + host + '" />',
  ].join("\n");
}

export const identifySnippet = 'window.webrerun.identify({ id: "user-123", name: "Jane Doe", email: "jane@example.com" });';

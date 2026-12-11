import { expect, test } from "vitest";
import { z } from "zod";

import { accessSchema, npmSnippet, projectFields, projectSchema, reactSnippet, recorderSnippet, settingsSchema, sourceMapSchema } from "./form-data";

/** The first message zod gives for each field, the way the form shows them. */
const messages = (result: z.ZodSafeParseResult<unknown>) =>
  Object.fromEntries((result.error?.issues ?? []).toReversed().map((issue) => [issue.path.join("."), issue.message]));

test("invalid retention produces a visible validation message", () => {
  const settings = { idle_minutes: 5, retention_days: 0, part_minutes: 30, part_mb: 50, session_mb: 200 };
  expect(messages(settingsSchema.safeParse(settings))).toEqual({ retention_days: "Retention must be between 1 and 3650 days." });
  expect(messages(settingsSchema.safeParse({ ...settings, retention_days: 1.5, idle_minutes: Number.NaN }))).toEqual({
    retention_days: "Retention must be between 1 and 3650 days.", idle_minutes: "Idle timeout must be between 1 and 120 minutes.",
  });
  expect(settingsSchema.parse({ ...settings, retention_days: 30 }).retention_days).toBe(30);
});

test("project fields check the name, rate, origins and paths, and save text left in the boxes", () => {
  const project = { ...projectFields(), name: "  Shop ", origins: ["https://shop.example.com"], origin: "http://localhost:3000", path: "/checkout" };
  expect(projectSchema.parse(project)).toMatchObject({
    name: "Shop", origins: ["https://shop.example.com", "http://localhost:3000"], path_prefixes: ["/checkout"], sample_rate: 100, mask_inputs: true,
  });
  expect(messages(projectSchema.safeParse({ ...project, name: " ", sample_rate: 101, origin: "https://shop.example.com/app", path: "checkout?x" }))).toEqual({
    name: "Enter a project name.",
    sample_rate: "Record rate must be between 0% and 100%.",
    origin: "Use an origin like https://app.example.com, with no path.",
    path: "Paths begin with / and have no query or fragment.",
  });
  expect(messages(projectSchema.safeParse({ ...project, origins: [], origin: "" }))).toEqual({ origin: "Add at least one website." });
  expect(messages(projectSchema.safeParse({ ...project, sample_rate: Number.NaN }))).toEqual({ sample_rate: "Record rate must be between 0% and 100%." });
});

test("a source map needs a script URL, and a file only to upload", () => {
  const map = new File(["{}"], "app.js.map");
  expect(messages(sourceMapSchema.safeParse({ script: "", map: null, operation: "upload" }))).toEqual({
    script: "Enter the compiled script URL.", map: "Choose a source map file up to 4 MiB.",
  });
  expect(sourceMapSchema.safeParse({ script: "https://app.example.com/app.js", map: null, operation: "remove" }).success).toBe(true);
  expect(sourceMapSchema.safeParse({ script: "https://app.example.com/app.js", map, operation: "upload" }).success).toBe(true);
});

test("recorder snippet includes the public URL and project key", () => {
  expect(recorderSnippet("https://records.example.test/", "abcdef012345abcdef012345")).toContain(
    '<script src="https://records.example.test/r.js" data-key="abcdef012345abcdef012345" async></script>',
  );
});

test("npm snippets use the ingest origin and project key", () => {
  const key = "abcdef012345abcdef012345";
  expect(npmSnippet("https://records.example.test/ingest/", key)).toBe([
    'import { init, identify } from "webrerun";',
    "",
    'init({ key: "abcdef012345abcdef012345", host: "https://records.example.test" });',
    "",
    "// Optional, after sign-in",
    'identify({ id: "user-123", name: "Jane Doe", email: "jane@example.com" });',
  ].join("\n"));
  expect(reactSnippet("https://records.example.test/", key)).toBe([
    'import { WebRerun } from "webrerun/react";',
    "",
    "// Inside <body>, once. Add user={{ id, name, email }} after sign-in.",
    '<WebRerun projectKey="abcdef012345abcdef012345" host="https://records.example.test" />',
  ].join("\n"));
  expect(() => npmSnippet("https://records.example.test/", '"; alert(1); "')).toThrow("Invalid recorder URL or project key");
  expect(() => reactSnippet("ftp://records.example.test/", key)).toThrow("Invalid recorder URL or project key");
});

test("member access keeps explicit project grants and owners inherit all projects", () => {
  const access = { role: "admin", project_ids: ["aaaa00000000", "bbbb00000000"] };
  expect(accessSchema.parse(access)).toEqual(access);
  expect(accessSchema.parse({ ...access, role: "owner" })).toEqual({ role: "owner", project_ids: [] });
  expect(messages(accessSchema.safeParse({ ...access, role: "other" }))).toEqual({ role: "Select a member role." });
  expect(messages(accessSchema.safeParse({ ...access, project_ids: ["../admins"] }))).toEqual({ project_ids: "Choose valid projects." });
});

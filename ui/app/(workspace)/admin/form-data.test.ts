import { expect, test } from "vitest";
import { readMemberAccess, readSettings, recorderSnippet } from "./form-data";

test("invalid retention produces a visible validation message", () => {
  const form = new FormData();
  for (const [field, value] of Object.entries({ idle_minutes: "5", retention_days: "0", part_minutes: "30", part_mb: "50", session_mb: "200" })) {
    form.set(field, value);
  }
  expect(() => readSettings(form)).toThrow("Retention must be between 1 and 3650 days.");
  form.set("retention_days", "30");
  expect(readSettings(form).retention_days).toBe(30);
});

test("recorder snippet includes the public URL and project key", () => {
  expect(recorderSnippet("https://records.example.test/", "abcdef012345abcdef012345")).toContain(
    '<script src="https://records.example.test/r.js" data-key="abcdef012345abcdef012345" async></script>',
  );
});

test("member access keeps explicit project grants and owners inherit all projects", () => {
  const form = new FormData();
  form.set("role", "admin");
  form.append("project_ids", "aaaa00000000");
  form.append("project_ids", "bbbb00000000");
  expect(readMemberAccess(form)).toEqual({ role: "admin", project_ids: ["aaaa00000000", "bbbb00000000"] });
  form.set("role", "owner");
  expect(readMemberAccess(form)).toEqual({ role: "owner", project_ids: [] });
  form.set("role", "other");
  expect(() => readMemberAccess(form)).toThrow("Select a member role.");
});

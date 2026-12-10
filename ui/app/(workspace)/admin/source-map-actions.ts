"use server";

import { api, ApiError } from "@/lib/api";

export async function saveSourceMap(project: string, _state: string, form: FormData) {
  const script = String(form.get("script") ?? "").trim();
  const path = "/api/projects/" + encodeURIComponent(project) + "/source-maps?" + new URLSearchParams({ script });
  try {
    if (form.get("operation") === "remove") {
      await api(path, { method: "DELETE" });
      return "Source map removed.";
    }
    const file = form.get("map");
    if (!(file instanceof File) || !file.size || file.size > 4 * 1024 * 1024) {
      return "Choose a source map file up to 4 MiB.";
    }
    await api(path, { method: "PUT", body: await file.text() });
    return "Source map saved.";
  } catch (error) {
    if (error instanceof ApiError) return error.message;
    throw error;
  }
}

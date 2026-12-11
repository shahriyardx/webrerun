import { api, apiMessage } from "@/lib/http";
import type { SourceMap } from "./form-data";

export async function saveSourceMap(project: string, { script, map, operation }: SourceMap) {
  const path = "/api/projects/" + encodeURIComponent(project) + "/source-maps?" + new URLSearchParams({ script });
  try {
    if (operation === "remove") {
      await api(path, { method: "DELETE" });
      return "Source map removed.";
    }
    await api(path, { method: "PUT", body: await map!.text() });
    return "Source map saved.";
  } catch (error) {
    return apiMessage(error);
  }
}

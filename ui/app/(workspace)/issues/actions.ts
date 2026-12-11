import { api, apiMessage } from "@/lib/http";
import { refresh } from "@/lib/use-api";

export async function saveIssueStatus(project: string, id: string, _state: string, data: FormData): Promise<string> {
  try {
    await api("/api/issues/" + encodeURIComponent(project) + "/" + encodeURIComponent(id), {
      method: "PUT",
      body: JSON.stringify({ status: data.get("status") }),
    });
  } catch (error) {
    return apiMessage(error);
  }
  refresh();
  return "";
}

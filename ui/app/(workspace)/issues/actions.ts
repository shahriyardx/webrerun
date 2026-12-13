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

/** Sets one status on many issues at once. Returns "" or the first error. */
export async function saveIssueStatuses(project: string, ids: string[], status: string): Promise<string> {
  const results = await Promise.allSettled(ids.map((id) =>
    api("/api/issues/" + encodeURIComponent(project) + "/" + encodeURIComponent(id), { method: "PUT", body: JSON.stringify({ status }) })));
  refresh();
  const failed = results.filter((result) => result.status === "rejected");
  if (!failed.length) return "";
  const reason = (failed[0] as PromiseRejectedResult).reason;
  return (failed.length === 1 ? "1 issue" : failed.length + " issues") + " could not be changed: " + apiMessage(reason);
}

import { api, apiMessage } from "@/lib/http";
import { sessionFilters, sessionQuery, type SessionFilters } from "@/lib/filters";
import { sessionPath, type SessionPage } from "@/lib/models";

export async function loadMore(filters: SessionFilters, cursor: string) {
  try {
    return { page: await api<SessionPage>("/api/sessions?" + sessionQuery(sessionFilters(filters), cursor)) };
  } catch (error) {
    return { error: apiMessage(error) };
  }
}

/** Deletes one recording; the error message, or "" when it is gone. */
export async function deleteSession(project: string, sid: string) {
  try {
    await api("/api/sessions/" + sessionPath(project, sid), { method: "DELETE" });
    return "";
  } catch (error) {
    return apiMessage(error);
  }
}

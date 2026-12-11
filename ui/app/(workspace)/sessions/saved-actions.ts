import { api, apiMessage } from "@/lib/http";
import { refresh } from "@/lib/use-api";

export async function changeSavedSearch(project: string, query: string, _state: string, form: FormData) {
  const path = "/api/saved-searches/" + encodeURIComponent(project);
  try {
    const remove = form.get("remove");
    if (typeof remove === "string") {
      await api(path + "/" + encodeURIComponent(remove), { method: "DELETE" });
    } else {
      await api(path, { method: "POST", body: JSON.stringify({ name: form.get("name"), query }) });
    }
    refresh();
    return remove ? "Search removed." : "Search saved.";
  } catch (error) {
    return apiMessage(error);
  }
}

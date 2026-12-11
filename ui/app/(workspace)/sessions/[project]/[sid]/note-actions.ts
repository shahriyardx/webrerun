import { api, apiMessage } from "@/lib/http";
import { sessionPath } from "@/lib/models";
import { refresh } from "@/lib/use-api";

export async function changeNote(project: string, sid: string, _state: string, form: FormData) {
  const collection = "/api/sessions/" + sessionPath(project, sid) + "/notes";
  const remove = form.get("remove");
  try {
    if (typeof remove === "string") {
      await api(collection + "/" + encodeURIComponent(remove), { method: "DELETE" });
    } else {
      await api(collection, { method: "POST", body: JSON.stringify({
        text: form.get("text"), offset_ms: Number(form.get("offset_ms")),
      }) });
    }
    refresh();
    return remove ? "Note deleted." : "Note added.";
  } catch (error) {
    return apiMessage(error);
  }
}

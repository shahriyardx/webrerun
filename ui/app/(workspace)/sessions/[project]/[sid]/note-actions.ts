"use server";

import { revalidatePath } from "next/cache";
import { api, ApiError } from "@/lib/api";
import { sessionPath } from "@/lib/models";

export async function changeNote(project: string, sid: string, _state: string, form: FormData) {
  const path = sessionPath(project, sid);
  const collection = "/api/sessions/" + path + "/notes";
  const remove = form.get("remove");
  try {
    if (typeof remove === "string") {
      await api(collection + "/" + encodeURIComponent(remove), { method: "DELETE" });
    } else {
      await api(collection, { method: "POST", body: JSON.stringify({
        text: form.get("text"), offset_ms: Number(form.get("offset_ms")),
      }) });
    }
    revalidatePath("/sessions/" + path);
    return remove ? "Note deleted." : "Note added.";
  } catch (error) {
    if (error instanceof ApiError) return error.message;
    throw error;
  }
}

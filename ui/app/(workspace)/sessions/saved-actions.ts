"use server";

import { revalidatePath } from "next/cache";
import { api, ApiError } from "@/lib/api";

export async function changeSavedSearch(project: string, query: string, _state: string, form: FormData) {
  const path = "/api/saved-searches/" + encodeURIComponent(project);
  try {
    const remove = form.get("remove");
    if (typeof remove === "string") {
      await api(path + "/" + encodeURIComponent(remove), { method: "DELETE" });
    } else {
      await api(path, { method: "POST", body: JSON.stringify({ name: form.get("name"), query }) });
    }
    revalidatePath("/sessions");
    return remove ? "Search removed." : "Search saved.";
  } catch (error) {
    if (error instanceof ApiError) return error.message;
    throw error;
  }
}

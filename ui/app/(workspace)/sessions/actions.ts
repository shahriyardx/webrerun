"use server";

import { redirect } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { sessionFilters, sessionQuery, type SessionFilters } from "@/lib/filters";
import { sessionPath, type SessionPage } from "@/lib/models";

export async function loadMore(filters: SessionFilters, cursor: string) {
  try {
    return { page: await api<SessionPage>("/api/sessions?" + sessionQuery(sessionFilters(filters), cursor)) };
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message };
    throw error;
  }
}

export async function deleteSession(project: string, sid: string) {
  try {
    await api("/api/sessions/" + sessionPath(project, sid), { method: "DELETE" });
  } catch (error) {
    if (error instanceof ApiError) return error.message;
    throw error;
  }
  redirect("/sessions?project=" + encodeURIComponent(project));
}

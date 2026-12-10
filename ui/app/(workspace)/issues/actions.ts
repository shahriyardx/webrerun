"use server";

import { revalidatePath } from "next/cache";

import { api, ApiError } from "@/lib/api";

export async function saveIssueStatus(project: string, id: string, _state: string, data: FormData): Promise<string> {
  try {
    await api("/api/issues/" + encodeURIComponent(project) + "/" + encodeURIComponent(id), {
      method: "PUT",
      body: JSON.stringify({ status: data.get("status") }),
    });
  } catch (error) {
    if (error instanceof ApiError) return error.message;
    throw error;
  }
  revalidatePath("/issues");
  return "";
}

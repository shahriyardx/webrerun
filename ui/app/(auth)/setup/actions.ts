"use server";

import { redirect } from "next/navigation";
import { api, ApiError } from "@/lib/api";

export async function setup(_previous: string, data: FormData) {
  try {
    await api("/api/setup", {
      method: "POST",
      body: JSON.stringify({ email: data.get("email"), password: data.get("password") }),
    });
  } catch (error) {
    if (error instanceof ApiError) return error.message;
    throw error;
  }
  redirect("/login");
}

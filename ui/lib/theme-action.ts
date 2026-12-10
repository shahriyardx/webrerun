"use server";

import { cookies } from "next/headers";
import { themeCookie, type Theme } from "./theme";

export async function saveTheme(theme: Theme) {
  (await cookies()).set(themeCookie, theme === "dark" ? "dark" : "light", {
    path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true,
  });
}

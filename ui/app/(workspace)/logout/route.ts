import { getLogoutFlow } from "@ory/nextjs/app";
import { NextResponse } from "next/server";
import { appOrigin } from "@/lib/auth";

export async function GET() {
  const origin = appOrigin();
  const login = new URL("/login", origin);
  try {
    const flow = await getLogoutFlow({ returnTo: login.toString() });
    const logout = new URL(flow.logout_url, origin);
    if (logout.origin !== origin) return NextResponse.redirect(login);
    return NextResponse.redirect(logout);
  } catch {
    return NextResponse.redirect(login);
  }
}

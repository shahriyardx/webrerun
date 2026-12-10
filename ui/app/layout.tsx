import type { Metadata } from "next";
import { Geist_Mono, Google_Sans_Flex } from "next/font/google";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { themeCookie } from "@/lib/theme";
import "./globals.css";

const sans = Google_Sans_Flex({ subsets: ["latin"], variable: "--font-google-sans", display: "swap" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

export const metadata: Metadata = {
  title: { default: "WebRerun", template: "%s · WebRerun" },
  description: "Session recordings and the browser activity behind them.",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await connection();
  // The theme is a cookie, read on the server, so the page never flashes the wrong theme.
  const dark = (await cookies()).get(themeCookie)?.value === "dark";
  return (
    <html lang="en" className={[sans.variable, mono.variable, "font-sans", dark ? "dark" : ""].join(" ").trim()}>
      <body>{children}</body>
    </html>
  );
}

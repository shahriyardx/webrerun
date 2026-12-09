import type { Metadata } from "next";
import { connection } from "next/server";
import "@fontsource-variable/instrument-sans";
import "@fontsource/ibm-plex-mono/400.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "WebRerun", template: "%s · WebRerun" },
  description: "Session recordings and the browser activity behind them.",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await connection();
  return (
    <html lang="en" className="font-sans">
      <body>{children}</body>
    </html>
  );
}

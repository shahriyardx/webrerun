import Link from "next/link";
import { CircleUser, ListVideo, LogOut, Settings2 } from "lucide-react";

import { Brand } from "@/components/brand";
import { api } from "@/lib/api";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const admin = await api<{ traits: { email: string } }>("/api/me");
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b bg-card">
        <div className="mx-auto flex min-h-16 max-w-[1440px] flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-2 sm:px-8">
          <Brand href="/sessions" />
          <nav aria-label="Workspace" className="order-3 flex w-full gap-2 sm:order-none sm:w-auto sm:flex-1">
            <Link className="nav-link" href="/sessions"><ListVideo aria-hidden /> Sessions</Link>
            <Link className="nav-link" href="/admin"><Settings2 aria-hidden /> Admin</Link>
          </nav>
          <div className="flex items-center gap-2">
            <Link className="nav-link" href="/settings" title={admin.traits.email}><CircleUser aria-hidden /><span className="hidden md:inline">Account</span><span className="sr-only md:hidden">Account</span></Link>
            <a className="nav-link" href="/logout" title="Sign out"><LogOut aria-hidden /><span className="sr-only">Sign out</span></a>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1440px] px-4 py-7 sm:px-8 sm:py-10">{children}</main>
    </div>
  );
}

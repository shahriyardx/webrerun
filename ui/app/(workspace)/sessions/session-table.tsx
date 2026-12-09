"use client";

import { useState, useTransition } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowDown, ChevronRight } from "lucide-react";
import Link from "next/link";

import { DataTable } from "@/components/application/data-table/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { dateTime, duration } from "@/lib/format";
import type { SessionFilters } from "@/lib/filters";
import { sessionPath, type Session, type SessionPage } from "@/lib/models";
import { loadMore } from "./actions";

const columns: ColumnDef<Session>[] = [
  {
    id: "user", header: "User", cell: ({ row: { original: session } }) => (
      <Link href={"/sessions/" + sessionPath(session.project_id, session.session_id)} className="group flex items-center gap-3 rounded-sm">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-accent text-xs font-bold text-accent-foreground">
          {(session.name || session.email || session.user_id || "A").slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0">
          <span className="block max-w-52 truncate font-semibold text-foreground group-hover:text-primary">{session.name || session.email || session.user_id || "Anonymous"}</span>
          {(session.name && session.email || session.user_id) && <span className="block max-w-52 truncate text-xs text-muted-foreground">{session.name && session.email || session.user_id}</span>}
        </span>
        <ChevronRight className="ml-auto size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden />
      </Link>
    ),
  },
  { accessorKey: "started_at", header: "Started", cell: ({ row }) => <time dateTime={new Date(row.original.started_at).toISOString()}>{dateTime(row.original.started_at)}</time> },
  { id: "length", header: "Length", cell: ({ row }) => <span className="font-mono text-xs">{duration(row.original.last_seen - row.original.started_at)}</span> },
  { accessorKey: "pages", header: "Pages" },
  { accessorKey: "errors", header: "Errors", cell: ({ row }) => row.original.errors ? <Badge variant="destructive">{row.original.errors}</Badge> : <span className="text-muted-foreground">0</span> },
  { accessorKey: "failed", header: "Failed requests", cell: ({ row }) => row.original.failed ? <Badge variant="destructive">{row.original.failed}</Badge> : <span className="text-muted-foreground">0</span> },
  {
    id: "device", header: "Device", cell: ({ row }) => (
      <div><span className="capitalize">{row.original.device || "Unknown"}</span>
        <span className="block text-xs text-muted-foreground">{[row.original.browser, row.original.os].filter(Boolean).join(" · ")}</span></div>
    ),
  },
  { id: "status", header: "Status", cell: ({ row }) => row.original.live ? <LiveBadge /> : <span className="text-xs text-muted-foreground">Ended</span> },
];

export function LiveBadge() {
  return <Badge variant="outline" className="gap-1.5 border-emerald-200 bg-emerald-50 text-emerald-800"><span className="size-1.5 rounded-full bg-emerald-600" /> Live</Badge>;
}

export function SessionTable({ initial, filters }: { initial: SessionPage; filters: SessionFilters }) {
  const [page, setPage] = useState(initial);
  const [error, setError] = useState("");
  const [loading, startTransition] = useTransition();

  function more() {
    setError("");
    startTransition(async () => {
      const result = await loadMore(filters, page.cursor);
      if (result.page) {
        const next = result.page;
        setPage((previous) => ({ sessions: [...previous.sessions, ...next.sessions], cursor: next.cursor }));
      } else setError(result.error || "Unable to load more recordings.");
    });
  }

  if (!page.sessions.length) return <div className="empty-state"><h2>No matching recordings</h2><p>New recordings will appear here as they arrive. Try a wider date range or clear filters.</p></div>;

  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-xs" aria-label="Recordings">
      <DataTable columns={columns} data={page.sessions} label="Recorded sessions" rowId={(row) => row.session_id + "/" + row.started_at} />
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-sm text-muted-foreground">
        <span aria-live="polite">{page.sessions.length} {page.sessions.length === 1 ? "session" : "sessions"} shown</span>
        {error && <span role="alert" className="text-destructive">{error}</span>}
        {page.cursor && <Button variant="outline" onClick={more} disabled={loading}>{loading ? "Loading…" : "Load more"}<ArrowDown data-icon="inline-end" /></Button>}
      </footer>
    </section>
  );
}

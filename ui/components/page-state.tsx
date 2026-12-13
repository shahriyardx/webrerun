import { Link } from "react-router";
import { ArrowRight, SearchX } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export type LoadingShape = "app" | "auth" | "page" | "table" | "rows" | "panel" | "replay" | "form" | "dashboard";

/**
 * Skeleton placeholder shaped like the content that is loading.
 * Screen readers hear "Loading…"; everyone else sees grey blocks where the page will be.
 */
export function Loading({ shape = "page" }: { shape?: LoadingShape }) {
  return (
    <div role="status" aria-label="Loading" className="min-w-0">
      <span className="sr-only">Loading…</span>
      {shape === "app" ? <AppSkeleton /> : shape === "auth" ? <AuthSkeleton /> : (
        <div className="grid gap-4">
          {shape !== "panel" && shape !== "rows" && shape !== "dashboard" && <HeadingSkeleton />}
          {(shape === "table" || shape === "rows") && <TableSkeleton />}
          {shape === "panel" && <PanelSkeleton />}
          {shape === "replay" && <ReplaySkeleton />}
          {shape === "form" && <FormSkeleton />}
          {shape === "dashboard" && <>
            <div className={cn(card, "grid grid-cols-2 gap-5 p-5 md:grid-cols-5")}>
              {[0, 1, 2, 3, 4].map((i) => <div key={i} className="grid gap-2.5"><Skeleton className="h-3 w-20" /><Skeleton className="h-6 w-14" /><Skeleton className="h-2.5 w-24" /></div>)}
            </div>
            <PanelSkeleton />
            <TableSkeleton rows={3} />
          </>}
          {shape === "page" && <>
            <div className="grid gap-4 sm:grid-cols-3">{[0, 1, 2].map((i) => <CardSkeleton key={i} className="h-[104px]" />)}</div>
            <TableSkeleton rows={4} />
          </>}
        </div>
      )}
    </div>
  );
}

const card = "rounded-card bg-surface shadow-(--hairline)";

function CardSkeleton({ className, children }: { className?: string; children?: React.ReactNode }) {
  return <div className={cn(card, "p-5", className)}>{children ?? <><Skeleton className="h-3.5 w-24" /><Skeleton className="mt-4 h-7 w-16" /></>}</div>;
}

function HeadingSkeleton() {
  return <div className="mt-2 mb-1 grid gap-2.5"><Skeleton className="h-7 w-48" /><Skeleton className="h-3.5 w-72 max-w-full" /></div>;
}

/** Rows like the sessions and issues tables: avatar, two lines, a few short cells. */
export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className={cn(card, "overflow-hidden")}>
      <div className="flex items-center gap-2.5 p-4"><Skeleton className="h-9 w-56 rounded-control" /><Skeleton className="h-9 w-28 rounded-control" /><Skeleton className="ml-auto h-9 w-24 rounded-control" /></div>
      {Array.from({ length: rows }, (_, i) => <RowSkeleton key={i} />)}
    </div>
  );
}

export function RowSkeleton() {
  return (
    <div className="flex items-center gap-4 border-t border-foreground/7 px-5 py-3.5">
      <Skeleton className="size-8 shrink-0 rounded-full" />
      <div className="grid min-w-0 flex-1 gap-2"><Skeleton className="h-3.5 w-40 max-w-full" /><Skeleton className="h-3 w-56 max-w-full" /></div>
      <Skeleton className="hidden h-3.5 w-20 sm:block" /><Skeleton className="hidden h-3.5 w-28 md:block" /><Skeleton className="h-3.5 w-16" />
    </div>
  );
}

function PanelSkeleton() {
  return (
    <CardSkeleton className="grid gap-4 p-6">
      <Skeleton className="h-4 w-52" /><Skeleton className="h-3 w-72 max-w-full" />
      <Skeleton className="h-64 w-full rounded-menu" />
    </CardSkeleton>
  );
}

function ReplaySkeleton() {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_384px]">
      <CardSkeleton className="grid gap-3 p-3">
        <Skeleton className="h-4 w-64 max-w-full" />
        <Skeleton className="aspect-[16/10] w-full rounded-menu" />
        <Skeleton className="h-8 w-full rounded-control" />
      </CardSkeleton>
      <CardSkeleton className="grid content-start gap-3">
        <Skeleton className="h-8 w-full rounded-control" />
        {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-10 w-full rounded-item" />)}
      </CardSkeleton>
    </div>
  );
}

function FormSkeleton() {
  return (
    <div className={cn(card, "overflow-hidden")}>
      <div className="flex items-center gap-3 p-6"><div className="grid flex-1 gap-2"><Skeleton className="h-5 w-44" /><Skeleton className="h-3 w-64 max-w-full" /></div><Skeleton className="h-8 w-32 rounded-control" /></div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="grid gap-3 border-t border-foreground/7 px-6 py-[22px]">
          <Skeleton className="h-3.5 w-36" /><Skeleton className="h-3 w-80 max-w-full" /><Skeleton className="h-10 w-full max-w-xl rounded-control" />
        </div>
      ))}
    </div>
  );
}

/** The whole signed-in shell: sidebar and a page, before the account has loaded. */
function AppSkeleton() {
  return (
    <div className="workspace-shell">
      <div className="workspace-sidebar">
        <div className="flex items-center gap-2"><Skeleton className="size-8 rounded-full" /><Skeleton className="h-4 w-24" /></div>
        <Skeleton className="h-10 w-full rounded-control" />
        <div className="grid gap-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-9 w-full rounded-item" />)}</div>
        <Skeleton className="mt-auto h-14 w-full rounded-menu" />
      </div>
      <div className="workspace-content pt-[72px]"><div className="grid gap-4"><HeadingSkeleton /><TableSkeleton /></div></div>
    </div>
  );
}

function AuthSkeleton() {
  return (
    <main className="grid min-h-dvh place-items-center bg-background px-5 py-12">
      <div className="grid w-full max-w-[360px] gap-4 rounded-card bg-surface p-7 shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)]">
        <div className="flex items-center gap-2.5"><Skeleton className="size-7 rounded-control" /><Skeleton className="h-4 w-24" /></div>
        <Skeleton className="h-5 w-40" /><Skeleton className="h-3 w-56" />
        {[0, 1].map((i) => <div key={i} className="grid gap-2"><Skeleton className="h-3 w-16" /><Skeleton className="h-9 w-full rounded-control" /></div>)}
        <Skeleton className="h-9 w-full rounded-control" />
      </div>
    </main>
  );
}

export function PageError({ message }: { message: string }) {
  return <Alert variant="destructive"><AlertDescription>{message}</AlertDescription></Alert>;
}

export function NotFound() {
  return (
    <section className="empty-state">
      <SearchX className="mb-2 size-8 text-primary" aria-hidden />
      <h2>Page not found</h2>
      <p>This page does not exist, or the link is no longer valid.</p>
      <Button asChild className="mt-2"><Link to="/sessions">Go to Sessions <ArrowRight data-icon="inline-end" /></Link></Button>
    </section>
  );
}

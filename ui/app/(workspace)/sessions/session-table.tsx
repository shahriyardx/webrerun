import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { ArrowDown, ArrowRight, Bot, CircleAlert, CloudOff, Monitor, Play, Smartphone, Tablet, User } from "lucide-react";
import { Link } from "react-router";
import { cn } from "cn";

import { RowSkeleton } from "@/components/page-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { dateTime, duration } from "@/lib/format";
import { sessionQuery, type SessionFilters } from "@/lib/filters";
import { sessionPath, type Session, type SessionPage } from "@/lib/models";
import { loadMore } from "./actions";

const avatarColors = ["#6366f1", "#10b981", "#f59e0b", "#ef4444", "#0ea5e9", "#ec4899", "#8b5cf6", "#14b8a6"];
const deviceIcons: Record<string, typeof Monitor> = { mobile: Smartphone, tablet: Tablet, bot: Bot };
const time = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });
const shortDay = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const keyHint = "h-5 bg-surface-high px-1.5 font-normal text-muted-foreground shadow-[inset_0_-1px_0_color-mix(in_srgb,var(--foreground)_10%,transparent)]";

// Times are UTC, like the rest of the app.
function startedLabel(ms: number, now = Date.now()) {
  const days = Math.floor(now / 864e5) - Math.floor(ms / 864e5);
  return (days === 0 ? "Today" : days === 1 ? "Yesterday" : shortDay.format(ms)) + ", " + time.format(ms);
}

function ago(ms: number, now = Date.now()) {
  const minutes = Math.floor((now - ms) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes + " min ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + " h ago";
  return Math.floor(minutes / 1440) + " d ago";
}

function path(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.pathname + parsed.search;
  } catch {
    return url;
  }
}

function who(session: Session) {
  if (session.name) return { title: session.name, detail: session.email || session.user_id, detailMono: !session.email };
  if (session.email) return { title: session.email, detail: session.user_id, detailMono: true };
  if (session.user_id) return { title: session.user_id, titleMono: true, detail: "user ID only", initials: "#" };
  return { title: "Anonymous", detail: session.session_id.slice(0, 16), detailMono: true, anonymous: true };
}

function Dot({ className }: { className?: string }) {
  return (
    <span className={cn("relative size-[7px] shrink-0 rounded-full bg-current", className)} aria-hidden>
      <span className="absolute inset-0 animate-ping rounded-full bg-current opacity-50" />
    </span>
  );
}

export function LiveBadge({ children = "Live" }: { children?: ReactNode }) {
  return <Badge variant="success" className="gap-1.5"><Dot />{children}</Badge>;
}

function Row({ session, longest }: { session: Session; longest: number }) {
  const href = "/sessions/" + sessionPath(session.project_id, session.session_id);
  const person = who(session);
  const length = session.last_seen - session.started_at;
  const color = avatarColors[[...(session.user_id || session.email || session.name)].reduce((sum, c) => sum + c.charCodeAt(0), 0) % avatarColors.length];
  const initials = person.initials ?? person.title.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  const dots = Math.max(1, Math.min(session.pages, 8));
  const urls = session.urls ?? [];
  const DeviceIcon = deviceIcons[session.device] ?? Monitor;
  const cell = "border-b border-foreground/6 px-3.5 py-[11px] align-middle";

  return (
    <tr className="group/row relative transition-colors hover:bg-surface-box has-[:focus-visible]:bg-surface-box dark:hover:bg-[oklch(0.215_0_0)] dark:has-[:focus-visible]:bg-[oklch(0.215_0_0)]">
      <td className={cn(cell, "pl-[22px]")}>
        <div className="flex items-center gap-3">
          <span aria-hidden style={person.anonymous ? undefined : { background: color }}
            className={cn("relative grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold text-white",
              person.anonymous && "bg-foreground/10 text-muted-foreground",
              session.live && "after:absolute after:-right-px after:-bottom-px after:size-2.5 after:rounded-full after:bg-success after:shadow-[0_0_0_2px_var(--surface-1)]")}>
            {person.anonymous ? <User className="size-[18px]" /> : initials || "?"}
          </span>
          <div className="min-w-0">
            <Link to={href} data-row-link
              className={cn("block max-w-[190px] truncate font-semibold transition-colors outline-none group-hover/row:text-primary focus-visible:text-primary after:absolute after:inset-0 after:cursor-pointer focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset",
                person.titleMono && "font-mono font-medium")}>
              {person.title}
            </Link>
            {person.detail && <small className={cn("block max-w-[190px] truncate text-[12.5px] text-muted-foreground", person.detailMono && "font-mono text-[11.5px]")}>{person.detail}</small>}
          </div>
        </div>
      </td>
      <td className={cell}>
        <time dateTime={new Date(session.started_at).toISOString()} title={dateTime(session.started_at)}
          className="block font-medium whitespace-nowrap tabular-nums">{startedLabel(session.started_at)}</time>
        {session.live ?
          <small className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-success"><Dot />Live now</small> :
          <small className="text-[12.5px] whitespace-nowrap text-muted-foreground">Ended {ago(session.last_seen)}</small>}
      </td>
      <td className={cell}>
        <div className="grid w-24 gap-1.5">
          <b className="font-mono text-[12.5px] font-medium">{duration(length)}</b>
          <div className="h-1 overflow-hidden rounded-full bg-surface-high">
            <span className={cn("block h-full rounded-full", session.live ? "bg-success" : "bg-primary")}
              style={{ width: Math.max(6, longest ? length / longest * 100 : 0) + "%" }} />
          </div>
        </div>
      </td>
      <td className={cell}>
        <div className="flex items-center">
          {Array.from({ length: dots }, (_, index) => (
            <span key={index} className="contents">
              {index > 0 && <span className="h-[1.5px] w-2 bg-border" />}
              <span className={cn("size-2 rounded-full", index === dots - 1 ? "bg-primary" : "bg-[color-mix(in_srgb,var(--primary)_35%,var(--surface-1))]")} />
            </span>
          ))}
          <span className="ml-2 text-[12.5px] whitespace-nowrap text-muted-foreground">{session.pages} {session.pages === 1 ? "page" : "pages"}</span>
        </div>
        {urls.length > 0 && (
          <span className="mt-[5px] block max-w-[210px] truncate font-mono text-[11.5px] text-muted-foreground" title={urls.map(path).join(" → ")}>
            {urls.length > 1 && <>{path(urls[0])} → </>}
            <b className="font-medium text-foreground/80">{path(urls[urls.length - 1])}</b>
          </span>
        )}
      </td>
      <td className={cell}>
        <div className="flex flex-wrap gap-1.5">
          {session.errors > 0 && <Badge variant="destructive"><CircleAlert />{session.errors} {session.errors === 1 ? "error" : "errors"}</Badge>}
          {session.failed > 0 && <Badge variant="warning"><CloudOff />{session.failed} failed</Badge>}
          {!session.errors && !session.failed && <span className="text-[12.5px] text-muted-foreground/70">None</span>}
        </div>
      </td>
      <td className={cn(cell, "pr-[18px]")}>
        <div className="flex items-center gap-2.5">
          <DeviceIcon className="size-[19px] shrink-0 text-muted-foreground" aria-label={session.device || "desktop"} />
          <div className="min-w-0">
            <b className="block font-medium whitespace-nowrap">{[session.browser, session.os].filter(Boolean).join(" · ") || "Unknown"}</b>
            {session.width > 0 && <small className="font-mono text-[11.5px] text-muted-foreground">{session.width} × {session.height}</small>}
          </div>
        </div>
      </td>
      <td className="relative w-0 border-b border-foreground/6 p-0">
        <div className="absolute top-1/2 right-[18px] flex -translate-y-1/2 bg-[linear-gradient(to_right,transparent,var(--surface-box)_40px)] pl-10 opacity-0 transition-opacity group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100 dark:bg-[linear-gradient(to_right,transparent,oklch(0.215_0_0)_40px)]">
          <Button asChild size="sm" tabIndex={-1}>
            <Link to={href}><Play data-icon="inline-start" className="fill-current" />{session.live ? "Watch live" : "Watch"}</Link>
          </Button>
        </div>
      </td>
    </tr>
  );
}

export function SessionTable({
  initial, filters, preview = false, header,
}: { initial: SessionPage; filters: SessionFilters; preview?: boolean; header?: ReactNode }) {
  const [page, setPage] = useState(initial);
  const [error, setError] = useState("");
  const [loading, startTransition] = useTransition();
  const table = useRef<HTMLTableElement>(null);

  // j / k move between rows; Enter on the focused row opens its replay.
  useEffect(() => {
    const move = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if ((event.key !== "j" && event.key !== "k") || event.metaKey || event.ctrlKey || event.altKey ||
        target.isContentEditable || target.matches("input, textarea, select")) return;
      const links = [...table.current?.querySelectorAll<HTMLElement>("[data-row-link]") ?? []];
      if (!links.length) return;
      const at = links.indexOf(target);
      links[at < 0 ? 0 : Math.min(links.length - 1, Math.max(0, at + (event.key === "j" ? 1 : -1)))].focus();
      event.preventDefault();
    };
    document.addEventListener("keydown", move);
    return () => document.removeEventListener("keydown", move);
  }, []);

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

  if (!page.sessions.length && !preview) return <div className="empty-state"><h2>No matching recordings</h2><p>New recordings will appear here as they arrive. Try a wider date range or clear filters.</p></div>;

  const query = sessionQuery(filters);
  const longest = Math.max(0, ...page.sessions.map((session) => session.last_seen - session.started_at));
  const th = "border-y border-foreground/7 bg-surface-box px-3.5 py-2.5 text-left text-[12.5px] font-medium whitespace-nowrap text-muted-foreground dark:bg-[oklch(0.19_0_0)]";
  return (
    <section className="animate-in overflow-hidden rounded-2xl bg-surface shadow-(--hairline) delay-75 duration-500 fade-in-0 slide-in-from-bottom-[6px]" aria-label="Recordings">
      {header}
      {page.sessions.length ?
        <div className="overflow-x-auto">
          <table ref={table} aria-label="Recorded sessions" className="w-full min-w-[920px] border-collapse text-sm">
            <thead>
              <tr>
                <th scope="col" className={cn(th, "pl-[22px]")}>User</th>
                <th scope="col" className={cn(th, "text-foreground")} aria-sort="descending">Started <ArrowDown className="inline size-4 align-[-3px]" aria-hidden /></th>
                <th scope="col" className={th}>Length</th>
                <th scope="col" className={th}>Pages</th>
                <th scope="col" className={th}>Signals</th>
                <th scope="col" className={cn(th, "pr-[18px]")}>Device</th>
                <th scope="col" className={cn(th, "w-0 p-0")}><span className="sr-only">Watch</span></th>
              </tr>
            </thead>
            <tbody>
              {page.sessions.map((session) => <Row key={session.project_id + "/" + session.session_id + "/" + session.started_at} session={session} longest={longest} />)}
            </tbody>
          </table>
        </div> :
        <p className={cn(header && "border-t", "px-[22px] py-8 text-sm text-muted-foreground")}>No recordings in this range.</p>}
      {loading && <div role="status" aria-label="Loading more sessions">{[0, 1, 2].map((i) => <RowSkeleton key={i} />)}</div>}
      <footer className="flex flex-wrap items-center gap-3 px-[22px] py-3.5 text-[13px] text-muted-foreground">
        <span aria-live="polite"><b className="font-semibold text-foreground tabular-nums">{page.sessions.length}</b> {page.sessions.length === 1 ? "session" : "sessions"} shown</span>
        {error && <span role="alert" className="text-destructive">{error}</span>}
        <span className="mx-auto">
          {preview ?
            <Button variant="outline" size="sm" asChild><Link to={query ? "/sessions?" + query : "/sessions"}>
              View all sessions <ArrowRight data-icon="inline-end" />
            </Link></Button> :
            page.cursor && <Button variant="outline" size="sm" onClick={more} disabled={loading}>
              <ArrowDown data-icon="inline-start" />Load more
            </Button>}
        </span>
        {page.sessions.length > 0 && (
          <span className="hidden items-center gap-1.5 text-xs sm:flex" aria-hidden>
            <Kbd className={keyHint}>j</Kbd><Kbd className={keyHint}>k</Kbd> move <Kbd className={keyHint}>↵</Kbd> watch
          </span>
        )}
      </footer>
    </section>
  );
}

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { ArrowDown, ArrowRight, Bot, CircleAlert, CloudOff, FileText, Monitor, Play, Smartphone, Tablet, User } from "lucide-react";
import { Link } from "react-router";
import { cn } from "@/lib/utils";

import { RowSkeleton } from "@/components/page-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { avatarColor, dateTime, duration } from "@/lib/format";
import { sessionQuery, type SessionFilters } from "@/lib/filters";
import { sessionPath, type Session, type SessionPage } from "@/lib/models";
import { visitFromFilters, visitParam, type Visit } from "@/lib/visit";
import { loadMore } from "./actions";

export const deviceIcons: Record<string, typeof Monitor> = { mobile: Smartphone, tablet: Tablet, bot: Bot };
const time = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });
const shortDay = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const keyHint = "h-5 bg-surface-high px-1.5 font-normal text-muted-foreground shadow-[inset_0_-1px_0_color-mix(in_srgb,var(--foreground)_10%,transparent)]";

// Times are UTC, like the rest of the app.
export function startedLabel(ms: number, now = Date.now()) {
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

/** With a Visited URL search, the replay opens at the first visit to that page. */
function Row({ session, visit }: { session: Session; visit: Visit | null }) {
  const href = "/sessions/" + sessionPath(session.project_id, session.session_id) + (visit ? "?visit=" + encodeURIComponent(visitParam(visit)) : "");
  const person = who(session);
  const length = session.last_seen - session.started_at;
  const color = avatarColor(session.user_id || session.email || session.name);
  const initials = person.initials ?? person.title.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  const DeviceIcon = deviceIcons[session.device] ?? Monitor;
  // Phones (below sm) restyle the same cells into a stacked row: name and time, then a wrapping line of facts.
  const cell = "border-b border-foreground/6 px-3.5 py-[11px] align-middle max-sm:border-0 max-sm:p-0";
  const quiet = !session.errors && !session.failed && !session.live;

  return (
    <tr className="group/row relative transition-colors max-sm:flex max-sm:flex-wrap max-sm:items-start max-sm:gap-x-2.5 max-sm:gap-y-1 max-sm:border-b max-sm:border-foreground/6 max-sm:py-3.5 max-sm:pr-[58px] max-sm:pl-16 max-sm:text-[12.5px] max-sm:text-muted-foreground max-sm:before:order-1 max-sm:before:basis-full hover:bg-surface-box has-[:focus-visible]:bg-surface-box dark:hover:bg-[oklch(0.215_0_0)] dark:has-[:focus-visible]:bg-[oklch(0.215_0_0)]">
      <td className={cn(cell, "pl-[22px] max-sm:min-w-0 max-sm:flex-1 max-sm:pl-0 max-sm:text-sm max-sm:text-foreground")}>
        <div className="flex items-center gap-3">
          <span aria-hidden style={person.anonymous ? undefined : { background: color }}
            className={cn("relative grid size-8 shrink-0 max-sm:absolute max-sm:top-3.5 max-sm:left-4 max-sm:size-9 place-items-center rounded-full text-xs font-semibold text-white",
              person.anonymous && "bg-foreground/10 text-muted-foreground",
              session.live && "after:absolute after:-right-px after:-bottom-px after:size-2.5 after:rounded-full after:bg-success after:shadow-[0_0_0_2px_var(--surface-1)]")}>
            {person.anonymous ? <User className="size-[18px]" /> : initials || "?"}
          </span>
          <div className="min-w-0">
            <Link to={href} data-row-link
              className={cn("block max-w-[190px] truncate font-semibold max-sm:max-w-none transition-colors outline-none group-hover/row:text-primary focus-visible:text-primary after:absolute after:inset-0 after:cursor-pointer focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset",
                person.titleMono && "font-mono font-medium")}>
              {person.title}
            </Link>
            {person.detail && <small className={cn("block max-w-[190px] truncate text-[12.5px] max-sm:max-w-none text-muted-foreground", person.detailMono && "font-mono text-[11.5px]")}>{person.detail}</small>}
          </div>
        </div>
      </td>
      <td className={cn(cell, "max-sm:shrink-0 max-sm:text-right")}>
        <time dateTime={new Date(session.started_at).toISOString()} title={dateTime(session.started_at)}
          className="block font-medium whitespace-nowrap tabular-nums max-sm:text-[13.5px] max-sm:text-foreground">{startedLabel(session.started_at)}</time>
        {session.live ?
          <small className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-success max-sm:hidden"><Dot />Live now</small> :
          <small className="text-[12.5px] whitespace-nowrap text-muted-foreground max-sm:hidden">Ended {ago(session.last_seen)}</small>}
        <small className="block text-[12.5px] sm:hidden">{duration(length)}</small>
      </td>
      <td className={cn(cell, "max-sm:hidden")}>
        <b className="font-mono text-[12.5px] font-medium whitespace-nowrap">{duration(length)}</b>
      </td>
      <td className={cn(cell, "max-sm:order-4 max-sm:flex max-sm:min-w-0 max-sm:items-center max-sm:gap-2.5")}>
        <div className="flex items-center max-sm:gap-1">
          <FileText className="mr-1.5 size-[15px] text-muted-foreground max-sm:mr-0" aria-hidden />
          <span className="text-[12.5px] whitespace-nowrap text-muted-foreground">{session.pages} {session.pages === 1 ? "page" : "pages"}</span>
        </div>
      </td>
      <td className={cn(cell, "max-sm:order-2", quiet && "max-sm:hidden")}>
        <div className="flex flex-wrap gap-1.5">
          {session.live && <span className="contents sm:hidden"><LiveBadge /></span>}
          {session.errors > 0 && <Badge variant="destructive"><CircleAlert />{session.errors} {session.errors === 1 ? "error" : "errors"}</Badge>}
          {session.failed > 0 && <Badge variant="warning"><CloudOff />{session.failed} failed</Badge>}
          {!session.errors && !session.failed && <span className="text-[12.5px] text-muted-foreground/70 max-sm:hidden">None</span>}
        </div>
      </td>
      <td className={cn(cell, "pr-[18px] max-sm:order-3 max-sm:pr-0")}>
        <div className="flex items-center gap-2.5 max-sm:gap-1">
          <DeviceIcon className="size-[19px] shrink-0 text-muted-foreground max-sm:size-[15px]" aria-label={session.device || "desktop"} />
          <div className="min-w-0">
            <b className="block font-medium whitespace-nowrap max-sm:font-normal">{[session.browser, session.os].filter(Boolean).join(" · ") || "Unknown"}</b>
            {session.width > 0 && <small className="font-mono text-[11.5px] text-muted-foreground max-sm:hidden">{session.width} × {session.height}</small>}
          </div>
        </div>
      </td>
      {/* Desktop: a Watch button shows on hover. Phones have no hover: a round play button always sits on the right. */}
      <td className="relative w-0 border-b border-foreground/6 p-0 max-sm:static max-sm:border-0">
        <div className="absolute top-1/2 right-[18px] flex -translate-y-1/2 bg-[linear-gradient(to_right,transparent,var(--surface-box)_40px)] pl-10 opacity-0 transition-opacity group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100 max-sm:right-3.5 max-sm:bg-none max-sm:pl-0 max-sm:opacity-100 dark:bg-[linear-gradient(to_right,transparent,oklch(0.215_0_0)_40px)] max-sm:dark:bg-none">
          <Button asChild size="sm" tabIndex={-1} className="max-sm:size-9 max-sm:bg-tonal max-sm:bg-none max-sm:p-0! max-sm:text-primary max-sm:shadow-none">
            <Link to={href}><Play data-icon="inline-start" className="fill-current max-sm:ml-0.5 max-sm:size-[15px]!" /><span className="max-sm:sr-only">{session.live ? "Watch live" : "Watch"}</span></Link>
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
  const visit = visitFromFilters(filters);
  const th = "border-y border-foreground/7 bg-surface-box px-3.5 py-2.5 text-left text-[12.5px] font-medium whitespace-nowrap text-muted-foreground dark:bg-[oklch(0.19_0_0)]";
  return (
    <section className="animate-in overflow-hidden rounded-card bg-surface shadow-(--hairline) delay-75 duration-500 fade-in-0 slide-in-from-bottom-[6px]" aria-label="Recordings">
      {header}
      {page.sessions.length ?
        <div className="overflow-x-auto">
          <table ref={table} aria-label="Recorded sessions" className="w-full min-w-[920px] border-collapse text-sm max-sm:block max-sm:min-w-0">
            <thead className="max-sm:hidden">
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
            <tbody className="max-sm:block">
              {page.sessions.map((session) => <Row key={session.project_id + "/" + session.session_id + "/" + session.started_at} session={session} visit={visit} />)}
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

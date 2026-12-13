import { startTransition, useActionState, useEffect, useRef, useState, type MouseEvent } from "react";
import { Link } from "react-router";
import { Tabs as TabsPrimitive } from "radix-ui";
import {
  ArrowDown, ArrowDownWideNarrow, ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, BellOff, ChartColumn, Check,
  ChevronDown, CircleAlert, CircleCheck, Clock, Copy, Ellipsis, History, Link2Off, MonitorPlay, Play,
  EllipsisVertical, ListChecks, RefreshCw, RotateCcw, Search, SquareTerminal, Users, X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { clock, dateTime } from "@/lib/format";
import { sessionPath } from "@/lib/models";
import { saveIssueStatus, saveIssueStatuses } from "./actions";
import { ago, shortTime, visibleIssues, type Issue, type IssueSort, type IssueStatus } from "./issue-filter";

const number = new Intl.NumberFormat("en");
const COLS = "grid grid-cols-[minmax(0,1fr)_76px_64px_76px_120px_172px]";
/** "·" before an item of the phone facts line. */
const DOT = "max-sm:before:mr-1.5 max-sm:before:content-['·']";

const tabs = [
  { status: "open", label: "Open" },
  { status: "resolved", label: "Resolved" },
  { status: "ignored", label: "Ignored" },
] as const;

const sorts = [
  { sort: "last_seen", label: "Last seen", icon: Clock },
  { sort: "first_seen", label: "First seen", icon: History },
  { sort: "occurrences", label: "Occurrences", icon: ChartColumn },
  { sort: "affected_users", label: "Affected users", icon: Users },
  { sort: "sessions", label: "Sessions", icon: MonitorPlay },
] as const;

const columns = [
  { sort: "occurrences", label: "Events" },
  { sort: "affected_users", label: "Users" },
  { sort: "sessions", label: "Sessions" },
] as const;

const statusBadge = {
  open: <Badge variant="destructive" className="h-[18px] px-1.5 text-[11px]">Open</Badge>,
  resolved: <Badge variant="success" className="h-[18px] px-1.5 text-[11px]">Resolved</Badge>,
  ignored: <Badge variant="secondary" className="h-[18px] px-1.5 text-[11px]">Ignored</Badge>,
};

export function IssueList({ issues, project, canManage, plus, now, newest, older }: {
  issues: Issue[]; project: string; canManage: boolean; plus: string; now: number; newest: string; older: string;
}) {
  const [status, setStatus] = useState<IssueStatus>("open");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<IssueSort>("last_seen");
  const [desc, setDesc] = useState(true);
  const [expanded, setExpanded] = useState("");
  // Mockup 34, option A: tick rows, then the filter bar turns into bulk actions.
  const [selected, setSelected] = useState(() => new Set<string>());
  const [anchor, setAnchor] = useState("");
  const [bulkError, setBulkError] = useState("");
  const [bulkPending, setBulkPending] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const shown = visibleIssues(issues, { status, query, sort, desc });
  const chosen = shown.filter((issue) => selected.has(issue.id));
  const selecting = canManage && chosen.length > 0;
  const clearSelection = () => { setSelected(new Set()); setAnchor(""); };

  /** Ticks or unticks one row; with Shift, every row from the last ticked one to this one. */
  function check(id: string, on: boolean, range: boolean) {
    const ids = shown.map((issue) => issue.id);
    const from = ids.indexOf(anchor), to = ids.indexOf(id);
    const span = range && from >= 0 && to >= 0 ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
    setSelected((previous) => {
      const next = new Set(previous);
      for (const item of span) if (on) next.add(item); else next.delete(item);
      return next;
    });
    setAnchor(id);
  }

  async function bulk(next: IssueStatus) {
    setBulkPending(true);
    setBulkError(await saveIssueStatuses(project, chosen.map((issue) => issue.id), next));
    setBulkPending(false);
    clearSelection();
  }
  const sortLabel = sorts.find((item) => item.sort === sort)!.label;
  const byTime = sort === "last_seen" || sort === "first_seen";
  const SortArrow = desc ? ArrowDown : ArrowUp;

  useEffect(() => {
    function focus(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      search.current?.focus();
    }
    addEventListener("keydown", focus);
    return () => removeEventListener("keydown", focus);
  }, []);

  useEffect(() => {
    if (!selecting) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") clearSelection(); };
    addEventListener("keydown", escape);
    return () => removeEventListener("keydown", escape);
  }, [selecting]);

  return (
    <TabsPrimitive.Root
      value={status}
      onValueChange={(value) => { setStatus(value as IssueStatus); clearSelection(); setBulkError(""); setExpanded(""); }}
    >
      {/* Mockup 30, option A: the filter bar sits above the list, like Sessions; status is a segmented switch. */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5 max-sm:gap-2">
      {selecting ? (
        <div role="toolbar" aria-label="Selected issues" className="flex h-8 items-center gap-1.5 max-sm:h-10 max-sm:flex-1">
          <span aria-live="polite" className="mr-1 text-[13px] font-semibold tabular-nums">{chosen.length} selected</span>
          {status === "open" ? <>
            <Button size="sm" className="h-8" disabled={bulkPending} onClick={() => void bulk("resolved")}><Check data-icon="inline-start" aria-hidden />Resolve</Button>
            <Button variant="outline" size="sm" className="h-8" disabled={bulkPending} onClick={() => void bulk("ignored")}><BellOff data-icon="inline-start" aria-hidden />Ignore</Button>
          </> : (
            <Button size="sm" className="h-8" disabled={bulkPending} onClick={() => void bulk("open")}><RotateCcw data-icon="inline-start" aria-hidden />Reopen</Button>
          )}
          <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" onClick={clearSelection}><X data-icon="inline-start" aria-hidden />Clear</Button>
        </div>
      ) : <>
      <label className="flex h-8 w-[300px] min-w-[180px] items-center gap-2 rounded-control bg-field px-2.5 text-muted-foreground shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent),inset_0_1px_2px_rgb(0_0_0/0.04)] transition-shadow focus-within:shadow-(--quiet-hover) max-sm:h-10 max-sm:w-auto max-sm:min-w-0 max-sm:flex-1">
        <Search className="size-[17px] shrink-0" aria-hidden />
        <input
          ref={search}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search error messages"
          aria-label="Search error messages"
          className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        <Kbd className="h-[18px] bg-surface-high px-1.5 font-normal text-muted-foreground shadow-[inset_0_-1px_0_color-mix(in_srgb,var(--foreground)_10%,transparent)] max-sm:hidden">/</Kbd>
      </label>
      <span aria-live="polite" className="sr-only">{number.format(shown.length)} {status} {shown.length === 1 ? "issue" : "issues"}</span>
      </>}
      <TabsPrimitive.List aria-label="Issue status" className="ml-auto inline-flex h-8 items-center gap-0.5 rounded-control bg-field p-[3px] shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)] max-sm:order-1 max-sm:ml-0 max-sm:h-10 max-sm:w-full">
        {tabs.map(({ status: value, label }) => {
          const count = issues.filter((issue) => issue.status === value).length;
          return (
            <TabsPrimitive.Trigger
              key={value}
              value={value}
              className="inline-flex h-full items-center justify-center gap-1.5 rounded-item px-2.5 text-[13px] font-medium whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=active]:bg-surface-high data-[state=active]:text-foreground data-[state=active]:shadow-[0_1px_2px_rgb(0_0_0/0.25)] max-sm:flex-1"
            >
              {label}
              <span className={"font-mono text-[11px] tabular-nums " + (value === "open" && count ? "text-destructive" : "text-muted-foreground")}>
                {number.format(count) + plus}
              </span>
            </TabsPrimitive.Trigger>
          );
        })}
      </TabsPrimitive.List>
      <div className={selecting ? "hidden" : "contents"}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 gap-1.5 px-2.5 text-[13px] max-sm:size-10 max-sm:p-0! [&_svg:not([class*='size-'])]:size-[17px]">
                  <ArrowDownWideNarrow data-icon="inline-start" className="max-sm:m-0" aria-hidden />
                  <span className="text-muted-foreground max-sm:sr-only">Sort</span><span className="max-sm:sr-only">{sortLabel}</span>
                  <ChevronDown data-icon="inline-end" className="max-sm:hidden" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-62">
                <DropdownMenuLabel>Sort issues by</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={sort} onValueChange={(value) => setSort(value as IssueSort)}>
                  {sorts.map(({ sort: value, label, icon: Icon }) => (
                    <DropdownMenuRadioItem key={value} value={value} className="font-medium data-[state=checked]:text-primary data-[state=checked]:[&_svg]:text-primary!">
                      <Icon aria-hidden />{label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="font-medium" onSelect={() => setDesc(!desc)}>
                  <ArrowUpDown aria-hidden />{byTime ? (desc ? "Oldest first" : "Newest first") : (desc ? "Fewest first" : "Most first")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
      </div>
      </div>

      {bulkError && <p role="alert" className="mb-3 flex items-center gap-2 rounded-control bg-destructive/10 px-3 py-2 text-[13px] text-destructive"><CircleAlert className="size-4 shrink-0" aria-hidden />{bulkError}</p>}
      <TabsPrimitive.Content value={status} className="overflow-hidden rounded-card bg-surface shadow-(--hairline) outline-none">
        <div className="relative overflow-x-auto">
          <div className="min-w-[760px] max-sm:min-w-0">
            <div className={COLS + " max-sm:hidden items-center border-b border-foreground/9 text-xs font-medium whitespace-nowrap text-muted-foreground"}>
              <span className="flex items-center gap-3 py-2.5 pr-3 pl-[26px]">
                {canManage && shown.length > 0 && (
                  <Checkbox aria-label="Select all issues on this page" checked={chosen.length === shown.length ? true : chosen.length ? "indeterminate" : false}
                    onCheckedChange={() => (chosen.length === shown.length ? clearSelection() : setSelected(new Set(shown.map((issue) => issue.id))))} />
                )}
                <span aria-hidden>Issue</span>
              </span>
              {columns.map((column) => (
                <span key={column.sort} className={"px-3 py-2.5 text-right" + (sort === column.sort ? " text-foreground" : "")}>
                  {column.label}{sort === column.sort && <SortArrow className="ml-0.5 inline size-4 align-[-3px]" />}
                </span>
              ))}
              <span className={"px-3 py-2.5" + (sort === "last_seen" ? " text-foreground" : "")}>
                Last seen{sort === "last_seen" && <SortArrow className="ml-0.5 inline size-4 align-[-3px]" />}
              </span>
              <span />
            </div>
            {shown.length ? (
              <ul aria-label={tabs.find((tab) => tab.status === status)!.label + " issues"}>
                {shown.map((issue) => (
                  <IssueRow
                    key={issue.id}
                    issue={issue}
                    project={project}
                    canManage={canManage}
                    now={now}
                    tab={status}
                    open={expanded === issue.id}
                    onToggle={() => setExpanded(expanded === issue.id ? "" : issue.id)}
                    selecting={selecting}
                    checked={selected.has(issue.id)}
                    onCheck={(on, range) => check(issue.id, on, range)}
                  />
                ))}
              </ul>
            ) : (
              <p className="border-b border-foreground/6 px-[22px] py-10 text-center text-sm text-muted-foreground">
                {query.trim() ? "No " + status + " issues match “" + query.trim() + "”." : "No " + status + " issues."}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-[22px] py-3 text-[13px] text-muted-foreground">
          <span className="flex items-center gap-1.5 text-[12.5px]">
            <RefreshCw className="size-[15px]" aria-hidden />Resolved issues reopen on their own if the error happens again.
          </span>
          {(newest || older) && (
            <nav className="flex items-center gap-2" aria-label="Issue pages">
              <PageLink href={newest}><ArrowLeft data-icon="inline-start" aria-hidden />Newest</PageLink>
              <PageLink href={older}>Older issues<ArrowRight data-icon="inline-end" aria-hidden /></PageLink>
            </nav>
          )}
        </div>
      </TabsPrimitive.Content>
    </TabsPrimitive.Root>
  );
}

function PageLink({ href, children }: { href: string; children: React.ReactNode }) {
  if (!href) return <Button variant="outline" size="sm" disabled>{children}</Button>;
  return <Button variant="outline" size="sm" asChild><Link to={href}>{children}</Link></Button>;
}

function IssueRow({ issue, project, canManage, now, tab, open, onToggle, selecting, checked, onCheck }: {
  issue: Issue; project: string; canManage: boolean; now: number; tab: IssueStatus;
  open: boolean; onToggle: () => void; selecting: boolean; checked: boolean; onCheck: (on: boolean, range: boolean) => void;
}) {
  const [error, action, pending] = useActionState(saveIssueStatus.bind(null, project, issue.id), "");
  const replay = issue.replay_offset >= 0 ? "/sessions/" + sessionPath(project, issue.session_id) + "?t=" + issue.replay_offset : "";
  const isNew = now - issue.first_seen < 86_400_000;

  function save(status: IssueStatus) {
    const data = new FormData();
    data.set("status", status);
    startTransition(() => action(data));
  }

  return (
    <li>
      <div
        onClick={onToggle}
        className={COLS + " group/row cursor-pointer items-center border-b border-foreground/6 transition-colors max-sm:flex max-sm:flex-wrap max-sm:items-start max-sm:gap-x-2.5 max-sm:gap-y-1.5 max-sm:px-4 max-sm:py-3.5 " + (open ?
          "bg-[color-mix(in_srgb,var(--primary)_6%,var(--surface-1))] shadow-[inset_3px_0_0_var(--primary)]" : "hover:bg-surface-box")}
      >
        <div className="grid min-w-0 grid-cols-[26px_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 py-2.5 pr-3 pl-[22px] max-sm:flex-1 max-sm:items-start max-sm:p-0">
          {canManage ? (
            // The status icon gives way to a tick box on hover, and for every row once one is ticked.
            <span className="row-span-2 grid size-[26px] place-items-center" onClick={(event) => event.stopPropagation()}>
              <span className={"col-start-1 row-start-1 " + (selecting ? "hidden" : "group-hover/row:hidden")}><StatusMark status={issue.status} /></span>
              <Checkbox aria-label={"Select " + issue.message} checked={checked}
                className={"col-start-1 row-start-1 " + (selecting ? "" : "hidden group-hover/row:grid")}
                onClick={(event: MouseEvent) => { event.preventDefault(); onCheck(!checked, event.shiftKey); }} />
            </span>
          ) : <StatusMark status={issue.status} />}
          <div className="flex min-w-0 items-center gap-2 max-sm:flex-wrap max-sm:gap-y-1">
            <button
              type="button"
              aria-expanded={open}
              title={issue.message}
              className="min-w-0 truncate rounded-item text-left font-mono text-[13px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 max-sm:line-clamp-2 max-sm:leading-[1.35] max-sm:whitespace-normal max-sm:wrap-anywhere"
            >
              {issue.message}
            </button>
            {issue.status !== tab && statusBadge[issue.status]}
            {isNew && <NewBadge className="max-sm:hidden" />}
          </div>
          <p className="max-sm:hidden truncate font-mono text-xs text-muted-foreground">First seen {ago(issue.first_seen, now).toLowerCase()}</p>
          {error && <p role="alert" className="col-start-2 text-xs text-destructive">{error}</p>}
        </div>
        {/* Phones: a ⋮ menu instead of the action buttons; hidden from 640px up, where the buttons show. */}
        <div onClick={(event) => event.stopPropagation()} className="sm:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="-my-1 -mr-1.5 size-8 text-muted-foreground" aria-label="Issue actions">
                <EllipsisVertical aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {replay && <DropdownMenuItem asChild><Link to={replay}><Play aria-hidden />Open replay at {clock(issue.replay_offset)}</Link></DropdownMenuItem>}
              {canManage && (issue.status === "open" ? <>
                <DropdownMenuItem disabled={pending} onSelect={() => save("resolved")}><Check aria-hidden />Resolve</DropdownMenuItem>
                <DropdownMenuItem disabled={pending} onSelect={() => save("ignored")}><BellOff aria-hidden />Ignore</DropdownMenuItem>
              </> : <DropdownMenuItem disabled={pending} onSelect={() => save("open")}><RotateCcw aria-hidden />Reopen</DropdownMenuItem>)}
              {canManage && <DropdownMenuItem onSelect={() => onCheck(!checked, false)}><ListChecks aria-hidden />{checked ? "Unselect" : "Select"}</DropdownMenuItem>}
              <DropdownMenuItem onSelect={() => navigator.clipboard?.writeText(issue.message)}><Copy aria-hidden />Copy message</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {/* Grid cells from 640px up; one facts line under the message on phones. */}
        <div className="max-sm:flex max-sm:basis-full max-sm:flex-wrap max-sm:items-center max-sm:gap-x-1.5 max-sm:gap-y-1 max-sm:pl-[38px] max-sm:text-[12.5px] max-sm:text-muted-foreground sm:contents">
          {isNew && <NewBadge className="sm:hidden" />}
          <Count value={issue.occurrences} label="event" />
          <Count value={issue.affected_users} label="user" className={DOT} />
          <Count value={issue.sessions} label="session" className="max-sm:hidden" />
          <div className={"px-3 py-2.5 max-sm:flex max-sm:items-center max-sm:p-0 max-sm:whitespace-nowrap " + DOT}>
            <time dateTime={new Date(issue.last_seen).toISOString()} title={dateTime(issue.last_seen)} className="block font-medium tabular-nums max-sm:inline max-sm:font-normal max-sm:lowercase">
              <span className="sr-only max-sm:not-sr-only">Last seen </span>{ago(issue.last_seen, now)}
            </time>
            <small className="block text-xs whitespace-nowrap text-muted-foreground tabular-nums max-sm:hidden">{shortTime(issue.last_seen, now)}</small>
          </div>
        </div>
        <div
          onClick={(event) => event.stopPropagation()}
          className={"max-sm:hidden flex justify-end gap-1 px-3 py-2.5 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100" + (open ? "" : " opacity-0")}
        >
          {replay && (
            <Button variant="outline" size="sm" className="h-[30px]" asChild>
              <Link to={replay} aria-label={"Open replay at " + clock(issue.replay_offset)} title="Open replay at the error">
                <Play data-icon="inline-start" className="fill-current" aria-hidden />Replay
              </Link>
            </Button>
          )}
          {canManage && (issue.status === "open" ?
            <Button variant="outline" size="icon-sm" className="size-[30px]" aria-label="Resolve" title="Resolve" disabled={pending} onClick={() => save("resolved")}>
              <Check aria-hidden />
            </Button> :
            <Button variant="outline" size="icon-sm" className="size-[30px]" aria-label="Reopen" title="Reopen" disabled={pending} onClick={() => save("open")}>
              <RotateCcw aria-hidden />
            </Button>)}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon-sm" className="size-[30px]" aria-label="More actions" title="More actions">
                <Ellipsis aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {canManage && issue.status === "open" && (
                <DropdownMenuItem disabled={pending} onSelect={() => save("ignored")}><BellOff aria-hidden />Ignore</DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => navigator.clipboard?.writeText(issue.message)}><Copy aria-hidden />Copy message</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {open && <IssueDetail issue={issue} replay={replay} now={now} canManage={canManage} pending={pending} save={save} />}
    </li>
  );
}

function StatusMark({ status }: { status: IssueStatus }) {
  const [tone, Icon] = {
    open: ["bg-destructive/10 text-destructive", CircleAlert],
    resolved: ["bg-success-soft text-success", CircleCheck],
    ignored: ["bg-surface-high text-muted-foreground", BellOff],
  }[status];
  return <span className={"row-span-2 grid size-[26px] place-items-center rounded-control " + tone} aria-hidden><Icon className="size-4" /></span>;
}

function NewBadge({ className }: { className: string }) {
  return <Badge className={"h-[18px] bg-chart-5/12 px-1.5 text-[11px] text-chart-5 " + className}>New</Badge>;
}

/** A table cell from 640px up; "12 events" in the facts line on phones. */
function Count({ value, label, className = "" }: { value: number; label: string; className?: string }) {
  return (
    <div className={"px-3 py-2.5 text-right tabular-nums max-sm:p-0 " + className}>
      {value ? <span className="font-medium max-sm:font-normal">{number.format(value)}</span> :
        <span className="text-muted-foreground" title={label === "user" ? "No identified users" : undefined}>—</span>}
      <span className="sr-only max-sm:not-sr-only"> {label + (value === 1 ? "" : "s")}</span>
    </div>
  );
}

function IssueDetail({ issue, replay, now, canManage, pending, save }: {
  issue: Issue; replay: string; now: number; canManage: boolean; pending: boolean; save: (status: IssueStatus) => void;
}) {
  return (
    <div className="grid gap-4 border-b border-foreground/6 bg-[color-mix(in_srgb,var(--primary)_3%,var(--surface-1))] px-[22px] pt-1 pb-5 shadow-[inset_3px_0_0_var(--primary)] max-sm:px-4 md:grid-cols-[minmax(0,1fr)_300px]">
      <section className="self-start overflow-hidden rounded-card bg-surface shadow-(--hairline)">
        <header className="flex items-center gap-2 border-b px-3.5 py-2.5 text-[13px] font-semibold">
          <SquareTerminal className="size-4 text-muted-foreground" aria-hidden />Error message
          <span className="min-w-0 truncate font-normal text-muted-foreground">· latest occurrence</span>
          <Button variant="ghost" size="icon-sm" className="ml-auto size-7" aria-label="Copy message" title="Copy message"
            onClick={() => navigator.clipboard?.writeText(issue.message)}>
            <Copy aria-hidden />
          </Button>
        </header>
        <div className="px-3.5 py-2.5">
          <p className="font-mono text-[12.5px] leading-[1.75] font-medium whitespace-pre-wrap wrap-anywhere text-destructive">{issue.message}</p>
          <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground italic">
            <Link2Off className="size-3.5" aria-hidden />No stack trace recorded
          </p>
        </div>
      </section>
      <div className="grid content-start gap-3">
        {replay && (
          <div className="grid gap-3 rounded-card bg-surface p-3.5 shadow-(--hairline)">
            <div aria-hidden className="relative h-[92px] overflow-hidden rounded-menu bg-surface-box bg-[linear-gradient(to_bottom,color-mix(in_srgb,var(--foreground)_6%,transparent)_0_14px,transparent_14px),repeating-linear-gradient(to_bottom,transparent_0_22px,color-mix(in_srgb,var(--foreground)_5%,transparent)_22px_30px)] shadow-[inset_0_0_0_1px_var(--border)]">
              <span className="absolute inset-0 m-auto grid size-[38px] place-items-center rounded-control bg-primary text-primary-foreground shadow-[0_6px_16px_-4px_color-mix(in_srgb,var(--primary)_70%,transparent)]">
                <Play className="size-5 fill-current" />
              </span>
            </div>
            <div className="flex justify-between gap-2 text-[12.5px] text-muted-foreground">
              <span>Latest replay <span className="font-mono">· {issue.session_id.slice(0, 4)}…{issue.session_id.slice(-3)}</span></span>
              <span className="font-mono">{shortTime(issue.last_seen, now).replace("Today ", "")}</span>
            </div>
            <Button size="sm" className="w-full" asChild>
              <Link to={replay}><Play data-icon="inline-start" className="fill-current" aria-hidden />Open replay at <span className="font-mono">{clock(issue.replay_offset)}</span></Link>
            </Button>
          </div>
        )}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3.5 gap-y-1.5 px-1 text-[13px] [&_dd]:text-right [&_dd]:tabular-nums [&_dt]:text-muted-foreground">
          <dt>First seen</dt><dd title={dateTime(issue.first_seen)}>{shortTime(issue.first_seen, now)}</dd>
          <dt>Last seen</dt><dd title={dateTime(issue.last_seen)}>{shortTime(issue.last_seen, now)}</dd>
          <dt>Issue ID</dt><dd className="font-mono text-xs" title={issue.id}>{issue.id.slice(0, 6)}…{issue.id.slice(-4)}</dd>
        </dl>
        {canManage && (
          <div className="flex gap-2 [&>*]:flex-1">
            {issue.status === "open" ? <>
              <Button variant="tonal" size="sm" disabled={pending} onClick={() => save("resolved")}><CircleCheck data-icon="inline-start" aria-hidden />Resolve</Button>
              <Button variant="outline" size="sm" disabled={pending} onClick={() => save("ignored")}><BellOff data-icon="inline-start" aria-hidden />Ignore</Button>
            </> : (
              <Button variant="tonal" size="sm" disabled={pending} onClick={() => save("open")}><RotateCcw data-icon="inline-start" aria-hidden />Reopen</Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

import { useEffect, useRef, useState, type ReactNode } from "react";
import type Player from "rrweb-player";
import { ChevronDown, ChevronRight, CircleAlert, CircleCheck, CloudOff, Gauge, Lock, X, MousePointer2Off, MousePointerClick, Tag } from "lucide-react";
import "rrweb-player/dist/style.css";

import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { clock, duration as formatDuration, formatBytes } from "@/lib/format";
import type { Log, NetworkRequest, PageView, Signal } from "@/lib/models";
import { replayEvents } from "@/lib/replay-events";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { isWebVital, pageVisits, PageWebVitals, vitalGood, vitalValue } from "./replay-vitals";
import { ReplayTimeline, type Marker } from "./replay-timeline";
import { ReplayNotes, type ReplayNote } from "./replay-notes";
import { PlayerControls } from "./player-controls";

// Tallest the recorded page may be drawn; tall (mobile) recordings get a narrower frame instead.
const MAX_HEIGHT = 650;

function failed(request: NetworkRequest) {
  return request.status === 0 || request.status >= 400;
}

function replayOffset(ts: number, start: number, length: number) {
  return Math.max(0, Math.min(length, ts - start));
}

function updateReplayTime(time: number) {
  const link = new URL(window.location.href);
  link.searchParams.set("t", String(Math.round(time)));
  window.history.replaceState(window.history.state, "", link);
}

/** Index of the last entry at or before the playhead. */
function current(entries: { ts: number }[], now: number) {
  let found = -1;
  entries.forEach((entry, index) => { if (entry.ts <= now) found = index; });
  return found;
}

function address(url: string) {
  try {
    const parsed = new URL(url);
    return { secure: parsed.protocol === "https:", host: parsed.host, path: parsed.pathname + parsed.search + parsed.hash };
  } catch {
    return { secure: false, host: "", path: url };
  }
}

const signalDetails = {
  rage_click: { label: "Rage click", Icon: MousePointerClick, color: "var(--destructive)" },
  dead_click: { label: "Dead click", Icon: MousePointer2Off, color: "var(--warning)" },
  custom_event: { label: "Custom event", Icon: Tag, color: "var(--primary)" },
};

const levelBadge: Record<string, string> = {
  error: "bg-destructive/10 text-destructive dark:bg-destructive/20",
  warn: "bg-warning/12 text-warning",
  warning: "bg-warning/12 text-warning",
  info: "bg-primary/12 text-primary",
};

const count = "font-mono text-[11.5px] font-normal text-muted-foreground tabular-nums in-data-[state=active]:text-primary";
const panelTab = "h-full flex-none rounded-none px-2.5 text-[13px] after:bottom-0! after:inset-x-2.5! focus-visible:rounded-item";
const scroll = "min-h-0 overflow-auto pt-1 pb-2 [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]";

const activityKey = "webrerun.replay-activity";

function readActivity() {
  try { return localStorage.getItem(activityKey) === "open"; } catch { return false; }
}

export function ReplayWorkspace({ url, startedAt, duration, initialTime, logs, network, pages, signals = [], notes, heading, actions }: {
  url: string;
  startedAt: number;
  duration: number;
  initialTime: number;
  logs: Log[];
  network: NetworkRequest[];
  pages: PageView[];
  signals?: Signal[];
  notes?: { project: string; sid: string; entries: ReplayNote[]; canWrite: boolean };
  heading?: ReactNode;
  actions?: ReactNode;
}) {
  const target = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const player = useRef<Player | null>(null);
  const pendingSeek = useRef<number | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "error">("loading");
  const [timeline, setTimeline] = useState({ start: startedAt, length: Math.max(1, duration) });
  const [ratio, setRatio] = useState<number | null>(null);
  const [scale, setScale] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [openLog, setOpenLog] = useState<number | null>(null);
  const [tab, setTab] = useState("console");
  // Mockup 33, option A: Console / Network / Pages / Signals start hidden so the
  // player gets the full width; the choice is remembered.
  const [activity, setActivity] = useState(() => readActivity());
  const showActivity = (open: boolean) => {
    setActivity(open);
    try { localStorage.setItem(activityKey, open ? "open" : "closed"); } catch { /* private mode */ }
  };
  const [time, setTime] = useState(initialTime);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [skipInactive, setSkipInactive] = useState(true);
  const [toast, setToast] = useState("");

  useEffect(() => {
    const root = target.current;
    if (!root) return;
    const abort = new AbortController();
    let resize: ResizeObserver | undefined;
    let instance: Player | undefined;

    async function createPlayer(element: HTMLDivElement) {
      try {
        const [response, { default: RRwebPlayer }] = await Promise.all([
          fetch(url, { cache: "no-store", signal: abort.signal }),
          import("rrweb-player"),
        ]);
        if (!response.ok) throw new Error("Replay request failed");
        const events = replayEvents(await response.json());
        if (abort.signal.aborted) return;
        if (events.length < 2) {
          setStatus("empty");
          return;
        }

        const dimensions = events.find((event) => event.type === 4)?.data;
        const measured = dimensions ? dimensions.height / dimensions.width : NaN;
        const ratio = Number.isFinite(measured) ? Math.min(2, Math.max(.4, measured)) : .625;
        const recordedWidth = dimensions?.width || 0;
        setRatio(ratio);
        const bounds = () => {
          // In fullscreen the recording fills the free space of the panel; otherwise it is capped at MAX_HEIGHT.
          const box = frame.current;
          const full = !!box && !!document.fullscreenElement?.contains(box);
          const tallest = full ? box.clientHeight : MAX_HEIGHT;
          const room = full ? box.clientWidth : element.clientWidth || MAX_HEIGHT / ratio;
          const width = Math.max(1, Math.floor(Math.min(room, tallest / ratio)));
          if (recordedWidth > 0) setScale(width / recordedWidth);
          return { width, height: Math.max(160, Math.round(width * ratio)) };
        };
        instance = new RRwebPlayer({
          target: element,
          props: {
            ...bounds(), events, autoPlay: false, skipInactive: true, speedOption: [1, 2, 4, 8],
            showWarning: false, showController: false, UNSAFE_replayCanvas: false,
            // rrweb-player never draws above 100% by default; 0 lets a small recording fill a wide player.
            maxScale: 0,
          },
        });
        player.current = instance;
        instance.addEventListener?.("ui-update-current-time", (detail) => {
          const payload = (detail as { payload?: unknown })?.payload;
          if (typeof payload === "number") setTime(payload);
        });
        instance.addEventListener?.("ui-update-player-state", (detail) => {
          setPlaying((detail as { payload?: unknown })?.payload === "playing");
        });
        const meta = instance.getMetaData();
        setTimeline({ start: meta.startTime, length: Math.max(1, meta.totalTime) });
        if (pendingSeek.current === null) {
          instance.goto(Math.min(initialTime, meta.totalTime), false);
          setTime(Math.min(initialTime, meta.totalTime));
        } else {
          const time = replayOffset(pendingSeek.current, meta.startTime, meta.totalTime);
          pendingSeek.current = null;
          instance.goto(time, false);
          setTime(time);
          updateReplayTime(time);
        }
        setStatus("ready");
        resize = new ResizeObserver(() => {
          instance?.$set(bounds());
          instance?.triggerResize();
        });
        resize.observe(element);
        if (frame.current) resize.observe(frame.current);
      } catch {
        if (!abort.signal.aborted) setStatus("error");
      }
    }

    void createPlayer(root);
    return () => {
      abort.abort();
      resize?.disconnect();
      if (instance) {
        instance.getReplayer?.()?.destroy();
        instance.$destroy();
        if (player.current === instance) player.current = null;
      }
    };
  }, [url, initialTime]);

  useEffect(() => {
    const change = () => setFullscreen(!!panel.current && document.fullscreenElement === panel.current);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);

  useEffect(() => {
    if (!toast) return;
    // A link we could not copy stays up longer so it can be copied by hand.
    const timer = setTimeout(() => setToast(""), toast === "Replay link copied" ? 1600 : 10_000);
    return () => clearTimeout(timer);
  }, [toast]);

  function seek(ts: number) {
    const time = replayOffset(ts, timeline.start, timeline.length);
    if (player.current) player.current.goto(time, playing);
    else if (status === "loading") pendingSeek.current = ts;
    setTime(time);
    setSelected(ts);
    updateReplayTime(time);
  }

  async function share(offset: number) {
    const link = new URL(window.location.href);
    link.searchParams.set("t", String(Math.round(offset)));
    try {
      await navigator.clipboard.writeText(link.toString());
      setToast("Replay link copied");
    } catch {
      setToast(link.toString());
    }
  }

  const now = timeline.start + time;
  const interactions = signals.filter((signal) => !isWebVital(signal)).sort((a, b) => a.ts - b.ts);
  const measurements = signals.filter(isWebVital).sort((a, b) => a.ts - b.ts);
  const visits = pageVisits(pages, measurements);
  const errors = logs.filter((entry) => entry.level === "error").length;
  const failures = network.filter(failed).length;
  const clicks = interactions.filter(({ kind }) => kind !== "custom_event").length;
  // No Signals lane: the Signals tab beside the player already lists them.
  const lanes: { label: string; color: string; markers: Marker[] }[] = [
    { label: "Errors", color: "var(--destructive)", markers: [
      ...logs.filter((entry) => entry.level === "error").map(({ ts }) =>
        ({ ts, label: "Console error", Icon: CircleAlert, color: "var(--destructive)", tab: "console" })),
      ...network.filter(failed).map(({ ts, method, url }) =>
        ({ ts, label: "Failed request · " + method + " " + url.split("?")[0], Icon: CloudOff, color: "var(--destructive)", tab: "network" })),
    ].sort((a, b) => a.ts - b.ts) },
    { label: "Slow pages", color: "var(--chart-2)", markers: measurements.filter((measurement) => !vitalGood(measurement)).map((measurement) => ({
      ts: measurement.ts, label: measurement.kind.toUpperCase() + " · " + vitalValue(measurement),
      Icon: Gauge, color: "var(--chart-2)", tab: "pages",
    })) },
  ].filter((lane) => lane.label !== "Slow pages" || lane.markers.length > 0);
  const visitPages = visits.map((visit) => visit.page);
  const currentVisit = current(visitPages, now);
  const shown = visitPages[Math.max(0, currentVisit)];
  const location = shown ? address(shown.url) : null;
  const ready = status === "ready";
  const currentLog = current(logs, now);
  const currentRequest = current(network, now);
  const currentSignal = current(interactions, now);
  const summary = {
    console: <><b className="font-semibold text-foreground">{logs.length}</b> messages · <b className="font-semibold text-destructive">{errors}</b> errors</>,
    network: <><b className="font-semibold text-foreground">{network.length}</b> requests · <b className="font-semibold text-destructive">{failures}</b> failed</>,
    pages: <><b className="font-semibold text-foreground">{visits.length}</b> page views · Web Vitals per page</>,
    signals: <><b className="font-semibold text-foreground">{clicks}</b> click signals · <b className="font-semibold text-foreground">{interactions.length - clicks}</b> custom events</>,
  }[tab];

  return (
    <>
      {/* Phones stack the heading over the actions; the heading becomes a two-column grid (avatar | name). */}
      <header className="mt-0.5 mb-[18px] grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 max-sm:grid-cols-1 max-sm:gap-3.5">
        <div className="flex min-w-0 items-center gap-3.5 max-sm:grid max-sm:grid-cols-[auto_minmax(0,1fr)] max-sm:gap-x-3 max-sm:gap-y-0">{heading}</div>
        <div className="flex items-center gap-2">
          {actions}
        </div>
      </header>

      <div className={cn("mb-4 grid gap-4", activity && "xl:grid-cols-[minmax(0,1fr)_384px]")}>
        <section ref={panel} aria-label="Session playback" className="flex min-w-0 flex-col rounded-card bg-surface shadow-(--hairline)">
          <div className="flex h-10 items-center gap-1.5 px-4 text-xs text-muted-foreground">
            {location?.secure && <Lock className="size-[13px] shrink-0" aria-hidden />}
            <span className="min-w-0 truncate font-mono">{location ? <>{location.host}<b className="font-medium text-foreground">{location.path}</b></> : "—"}</span>
            <span className="ml-auto shrink-0 font-mono text-[11px]" title="Drawn at this share of the recorded size">
              {ready && scale > 0 && Math.round(scale * 100) + "%"}
            </span>
          </div>
          <div ref={frame} className={cn("mx-3 overflow-hidden rounded-menu bg-surface-box", fullscreen && "flex min-h-0 flex-1 items-center")}>
            <div className="mx-auto w-full overflow-hidden" style={ratio && !fullscreen ? { maxWidth: Math.round(MAX_HEIGHT / ratio) } : undefined}>
              <div ref={target} data-replay-player className="replay-player" hidden={!ready} />
              {status === "loading" && (
                <div role="status" aria-label="Loading recording" className="aspect-[16/10] p-3"><Skeleton className="size-full rounded-item" /></div>
              )}
              {!ready && status !== "loading" && (
                <div className="grid aspect-[16/10] place-items-center bg-surface-box p-4 text-center text-sm text-muted-foreground" role="status">
                  {status === "empty" && "No screen events are available for this session yet."}
                  {status === "error" && "The recording could not be loaded. Refresh the page to retry."}
                </div>
              )}
            </div>
          </div>
          <ReplayTimeline lanes={lanes} timeline={timeline} time={time} selected={selected} disabled={!ready}
            onSeek={({ ts, tab }) => { setTab(tab); showActivity(true); seek(ts); }}
            onScrub={(offset) => seek(timeline.start + offset)} />
          <PlayerControls time={time} length={timeline.length} playing={playing} speed={speed} skipInactive={skipInactive} disabled={!ready}
            onToggle={() => player.current?.toggle()}
            onSeek={(offset) => seek(timeline.start + offset)}
            onSpeed={(value) => { player.current?.setSpeed(value); setSpeed(value); }}
            onSkipInactive={() => { player.current?.toggleSkipInactive(); setSkipInactive(!skipInactive); }}
            onFullscreen={() => void (document.fullscreenElement ? document.exitFullscreen() : panel.current?.requestFullscreen())}
            activity={{ open: activity, problems: errors + failures, onToggle: () => showActivity(!activity) }} />
        </section>

        {activity && <section aria-label="Session activity" className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-card bg-surface shadow-(--hairline) max-xl:h-[34rem] xl:[contain:size]">
          <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1 gap-0">
            <div className="border-b border-foreground/8 px-2">
              <TabsList variant="line" className="h-11! w-full gap-0 p-0">
                <TabsTrigger value="console" className={panelTab}>Console<span className={count} aria-hidden>{logs.length}</span></TabsTrigger>
                <TabsTrigger value="network" className={panelTab}>Network<span className={count} aria-hidden>{network.length}</span></TabsTrigger>
                <TabsTrigger value="pages" className={panelTab}>Pages<span className={count} aria-hidden>{visits.length}</span></TabsTrigger>
                <TabsTrigger value="signals" className={panelTab}>Signals<span className={count} aria-hidden>{interactions.length}</span></TabsTrigger>
                <Button type="button" variant="ghost" size="icon-sm" className="my-auto ml-auto shrink-0 text-muted-foreground" aria-label="Hide console and network"
                  onClick={() => showActivity(false)}><X /></Button>
              </TabsList>
            </div>
            <p className="border-b border-foreground/6 px-4 py-2.5 text-[12.5px] text-muted-foreground">{summary}</p>
            <TabsContent value="console" className={scroll}>
              {logs.length ? logs.map((entry, index) => {
                const error = entry.level === "error";
                // A stack trace folds under the message line; clicking the row opens it.
                const [head, ...stack] = (entry.mapped_message || entry.message).split("\n");
                const open = openLog === index;
                return (
                  <button key={index} type="button" onClick={() => { seek(entry.ts); setOpenLog(open ? null : index); }}
                    aria-pressed={selected === entry.ts} aria-expanded={stack.length ? open : undefined} className="activity-row"
                    data-kind="log" data-current={index === currentLog || undefined} data-error={error || undefined}>
                    <span className="flex items-center gap-2">
                      <time className="activity-time">{clock(entry.ts - timeline.start)}</time>
                      <Badge variant="secondary" className={cn("h-[18px] px-1.5 font-mono text-[10.5px] tracking-[.03em] uppercase", levelBadge[entry.level] ?? "bg-surface-high text-muted-foreground")}>{entry.level}</Badge>
                    </span>
                    <span className="min-w-0 font-mono text-[12.5px] leading-normal wrap-anywhere text-foreground/90">
                      {head}
                      {stack.length > 0 && (open
                        ? <span className="mt-1 block text-[11.5px] leading-[1.55] whitespace-pre-wrap text-muted-foreground">{stack.map((line) => line.trim()).join("\n")}</span>
                        : <span className="mt-0.5 block font-sans text-[11.5px] text-muted-foreground">{stack.length} stack {stack.length === 1 ? "line" : "lines"}</span>)}
                    </span>
                  </button>
                );
              }) : <p className="activity-empty">No console messages were recorded.</p>}
            </TabsContent>
            <TabsContent value="network" className={scroll}>
              {network.length ? network.map((entry, index) => {
                const bad = failed(entry);
                return (
                  <div key={index}>
                    <button type="button" className="activity-row" aria-expanded={expanded === index} aria-pressed={selected === entry.ts}
                      data-current={index === currentRequest || undefined} data-error={bad || undefined}
                      onClick={() => { seek(entry.ts); setExpanded(expanded === index ? null : index); }}>
                      <time className="activity-time">{clock(entry.ts - timeline.start)}</time>
                      <span className="flex min-w-0 items-center gap-2">
                        <span className={cn("w-8 shrink-0 font-mono text-xs font-semibold tabular-nums", bad ? "text-destructive" : "text-success")}>{entry.status || "ERR"}</span>
                        <span className="w-10 shrink-0 font-mono text-[11px] font-semibold text-muted-foreground">{entry.method}</span>
                        <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground/85" title={entry.url}>{address(entry.url).path}</span>
                        <span className={cn("shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums", entry.duration > 1000 && "text-warning")}>{entry.duration < 1000 ? Math.round(entry.duration) + " ms" : (entry.duration / 1000).toFixed(1) + " s"}</span>
                        {expanded === index ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                      </span>
                    </button>
                    {expanded === index && (
                      <div className="mr-4 mb-2 ml-[58px] grid gap-1.5 rounded-menu bg-surface-box px-3 py-2.5 text-xs">
                        <span className="font-mono wrap-anywhere text-foreground/85">{entry.url}</span>
                        <span className="font-mono text-muted-foreground">{formatBytes(entry.size)}{entry.error && " · " + entry.error}</span>
                        {entry.request_body && <><strong className="font-semibold">Request body</strong><pre className="font-mono text-[11.5px] leading-[1.55] wrap-anywhere whitespace-pre-wrap text-foreground/85">{entry.request_body}</pre></>}
                        {entry.response_body && <><strong className="font-semibold">Response body</strong><pre className="font-mono text-[11.5px] leading-[1.55] wrap-anywhere whitespace-pre-wrap text-foreground/85">{entry.response_body}</pre></>}
                        {!entry.request_body && !entry.response_body && <span className="text-muted-foreground">No bodies captured.</span>}
                      </div>
                    )}
                  </div>
                );
              }) : <p className="activity-empty">No requests were recorded.</p>}
            </TabsContent>
            <TabsContent value="pages" className={scroll}>
              {visits.length ? visits.map((visit, index) => {
                const { host, path } = address(visit.page.url);
                const firstHost = address(visits[0].page.url).host;
                // The site title rarely changes between pages, so show it only when it does.
                const title = visit.page.title && (index === 0 || visit.page.title !== visits[index - 1].page.title) ? visit.page.title : "";
                const stay = (visits[index + 1]?.page.ts ?? timeline.start + timeline.length) - visit.page.ts;
                // The highlight wraps the row and its Web Vitals chips as one block.
                return (
                  <div key={index} className="activity-group" data-current={index === currentVisit || undefined}>
                    <button type="button" onClick={() => seek(visit.page.ts)} aria-pressed={selected === visit.page.ts} className="activity-row">
                      <time className="activity-time">{clock(visit.page.ts - timeline.start)}</time>
                      <span className="min-w-0">
                        <span className="flex items-baseline gap-2">
                          <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] font-medium" title={visit.page.url}>{path || "/"}</span>
                          {stay >= 1000 && <span className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums" title="Time on this page">{formatDuration(stay)}</span>}
                        </span>
                        {(title || (host && host !== firstHost)) && (
                          <span className="mt-0.5 block truncate text-xs text-muted-foreground">{[title, host !== firstHost && host].filter(Boolean).join(" · ")}</span>
                        )}
                      </span>
                    </button>
                    <PageWebVitals visit={visit} selected={selected} seek={seek} />
                  </div>
                );
              }) : <p className="activity-empty">No page views were recorded.</p>}
            </TabsContent>
            <TabsContent value="signals" className={scroll}>
              {interactions.length ? interactions.map(({ ts, kind, name, properties, value, url }, index) => {
                const { Icon, label, color } = signalDetails[kind];
                const fields = Object.entries(properties ?? {});
                return (
                  <button key={index} type="button" onClick={() => seek(ts)} aria-pressed={selected === ts} className="activity-row"
                    data-current={index === currentSignal || undefined}>
                    <time className="activity-time">{clock(ts - timeline.start)}</time>
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 text-[13px]">
                        <Icon className="size-3.5 shrink-0" style={{ color }} aria-hidden />
                        <span className="truncate font-medium">{kind === "custom_event" ? name : label}</span>
                        {kind !== "custom_event" && value > 1 && <span className="text-xs text-muted-foreground">{value} clicks</span>}
                      </span>
                      {(fields.length > 0 || (kind !== "custom_event" && url)) && (
                        <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 pl-[22px] text-xs text-muted-foreground">
                          {fields.map(([key, value]) => (
                            <span key={key} className="min-w-0 wrap-anywhere">{key} <span className="font-mono text-foreground/80">{String(value)}</span></span>
                          ))}
                          {kind !== "custom_event" && url && <span className="min-w-0 truncate font-mono">{address(url).path}</span>}
                        </span>
                      )}
                    </span>
                  </button>
                );
              }) : <p className="activity-empty">No click signals or custom events were recorded.</p>}
            </TabsContent>
          </Tabs>
        </section>}
      </div>

      {notes && <ReplayNotes project={notes.project} sid={notes.sid} notes={notes.entries} canWrite={notes.canWrite}
        time={Math.round(Math.max(0, Math.min(timeline.length, time)))}
        seek={(offset) => seek(timeline.start + offset)} share={(offset) => void share(offset)} />}

      <div role="status" className={cn("pointer-events-none fixed bottom-7 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-menu bg-[oklch(0.205_0_0)] px-4 py-2.5 text-[13.5px] font-medium text-white transition-all duration-200 dark:bg-[oklch(0.3_0_0)]",
        toast ? "pointer-events-auto translate-y-0 opacity-100" : "translate-y-5 opacity-0")}>
        {toast && <><CircleCheck className="size-[18px] shrink-0 text-green-400" aria-hidden /><span className="wrap-anywhere">{toast}</span></>}
      </div>
    </>
  );
}

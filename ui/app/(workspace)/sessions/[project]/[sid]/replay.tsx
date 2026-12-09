"use client";

import { useEffect, useRef, useState } from "react";
import type Player from "rrweb-player";
import { AlertCircle, ChevronDown, ChevronRight, Film, Globe, Terminal } from "lucide-react";
import "rrweb-player/dist/style.css";

import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { clock, formatBytes } from "@/lib/format";
import type { Log, NetworkRequest, PageView } from "@/lib/models";

type Events = ConstructorParameters<typeof Player>[0]["props"]["events"];

function replayEvents(value: unknown): Events {
  if (!Array.isArray(value)) return [];
  const sorted = value.filter((event) => event && typeof event === "object" &&
    Number.isFinite(event.timestamp) && Number.isInteger(event.type) &&
    event.type >= 0 && event.type <= 6 && "data" in event)
    .sort((a, b) => a.timestamp - b.timestamp) as Events;
  const start = sorted.findIndex((event) => event.type === 2);
  if (start < 0) return [];
  let beginning = start;
  while (beginning > 0 && [0, 1, 4].includes(sorted[beginning - 1].type)) beginning--;
  return sorted.slice(beginning);
}

function failed(request: NetworkRequest) {
  return request.status === 0 || request.status >= 400;
}

export function ReplayWorkspace({ url, startedAt, duration, initialTime, logs, network, pages }: {
  url: string;
  startedAt: number;
  duration: number;
  initialTime: number;
  logs: Log[];
  network: NetworkRequest[];
  pages: PageView[];
}) {
  const target = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "error">("loading");
  const [timeline, setTimeline] = useState({ start: startedAt, length: Math.max(1, duration) });
  const [selected, setSelected] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);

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
        const ratio = dimensions ? Math.min(2, Math.max(.4, dimensions.height / dimensions.width)) : .5625;
        const bounds = () => {
          const width = Math.max(1, Math.floor(element.clientWidth));
          return { width, height: Math.min(650, Math.max(160, Math.round(width * (Number.isFinite(ratio) ? ratio : .5625)))) };
        };
        instance = new RRwebPlayer({
          target: element,
          props: {
            ...bounds(), events, autoPlay: false, skipInactive: true, speedOption: [1, 2, 4, 8],
            showWarning: false, UNSAFE_replayCanvas: false,
          },
        });
        player.current = instance;
        const meta = instance.getMetaData();
        setTimeline({ start: meta.startTime, length: Math.max(1, meta.totalTime) });
        instance.goto(Math.min(initialTime, meta.totalTime), false);
        setStatus("ready");
        resize = new ResizeObserver(() => {
          instance?.$set(bounds());
          instance?.triggerResize();
        });
        resize.observe(element);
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

  function seek(ts: number) {
    const time = Math.max(0, Math.min(timeline.length, ts - timeline.start));
    player.current?.goto(time, false);
    setSelected(ts);
    const link = new URL(window.location.href);
    link.searchParams.set("t", String(Math.round(time)));
    window.history.replaceState(window.history.state, "", link);
  }

  const markers = [
    ...logs.filter((entry) => entry.level === "error").map((entry) => ({ ts: entry.ts, label: "Console error" })),
    ...network.filter(failed).map((entry) => ({ ts: entry.ts, label: "Failed request" })),
  ].sort((a, b) => a.ts - b.ts);

  return (
    <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(330px,1fr)]">
      <section aria-label="Session playback" className="min-w-0 overflow-hidden rounded-xl border bg-card shadow-xs">
        <div className="flex min-h-12 items-center gap-2 border-b px-4 text-sm font-semibold"><Film className="size-4 text-primary" aria-hidden /> Playback</div>
        {markers.length > 0 && (
          <div className="border-b px-4 py-2.5">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>Event markers</span><span className="font-mono">{clock(timeline.length)}</span></div>
            <div className="relative mx-1.5 h-5 rounded-sm bg-muted" aria-label="Timeline markers">
              {markers.map((marker, index) => (
                <button
                  key={index}
                  type="button"
                  className="absolute top-1/2 grid size-4 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-sm hover:bg-destructive/15 focus-visible:ring-2 focus-visible:ring-ring"
                  style={{ left: Math.min(100, Math.max(0, (marker.ts - timeline.start) / timeline.length * 100)) + "%" }}
                  onClick={() => seek(marker.ts)}
                  title={marker.label + " at " + clock(marker.ts - timeline.start)}
                  aria-label={marker.label + " at " + clock(marker.ts - timeline.start)}
                ><AlertCircle className="size-3 text-destructive" aria-hidden /></button>
              ))}
            </div>
          </div>
        )}
        <div ref={target} data-replay-player className="replay-player min-w-0 overflow-hidden" />
        {status !== "ready" && (
          <div className="grid min-h-44 place-items-center p-4 text-center text-sm text-muted-foreground" role="status">
            {status === "loading" && "Loading recording…"}
            {status === "empty" && "No screen events are available for this session yet."}
            {status === "error" && "The recording could not be loaded. Refresh the page to retry."}
          </div>
        )}
      </section>

      <section aria-label="Session activity" className="min-w-0 overflow-hidden rounded-xl border bg-card shadow-xs">
        <Tabs defaultValue="console" className="gap-0">
          <div className="border-b p-3">
            <TabsList className="h-auto w-full justify-start">
              <TabsTrigger value="console"><Terminal aria-hidden /> Console</TabsTrigger>
              <TabsTrigger value="network"><Globe aria-hidden /> Network</TabsTrigger>
              <TabsTrigger value="pages">Pages</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="console" className="max-h-[550px] overflow-auto">
            {logs.length ? logs.map((entry, index) => (
              <button key={index} type="button" onClick={() => seek(entry.ts)} aria-pressed={selected === entry.ts} className="activity-row">
                <span className="flex items-center gap-2">
                  <time className="activity-time">{clock(entry.ts - startedAt)}</time>
                  <Badge variant={entry.level === "error" ? "destructive" : "outline"} className="uppercase">{entry.level}</Badge>
                </span>
                <span className="wrap-anywhere whitespace-pre-wrap font-mono text-xs">{entry.message}</span>
              </button>
            )) : <p className="activity-empty">No console messages were recorded.</p>}
          </TabsContent>
          <TabsContent value="network" className="max-h-[550px] overflow-auto">
            {network.length ? network.map((entry, index) => (
              <div key={index}>
                <button type="button" className="activity-row" aria-expanded={expanded === index} aria-pressed={selected === entry.ts}
                  onClick={() => { seek(entry.ts); setExpanded(expanded === index ? null : index); }}>
                  <span className="flex items-center gap-2">
                    <time className="activity-time">{clock(entry.ts - startedAt)}</time>
                    <Badge variant={failed(entry) ? "destructive" : "outline"}>{entry.status || "Failed"}</Badge>
                    <span className="font-mono text-xs">{entry.method}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{entry.duration} ms</span>
                    {expanded === index ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
                  </span>
                  <span className="wrap-anywhere font-mono text-xs">{entry.url}</span>
                </button>
                {expanded === index && (
                  <div className="grid gap-2 border-b bg-muted px-4 py-3 text-xs">
                    <span className="text-muted-foreground">{formatBytes(entry.size)}{entry.error && " · " + entry.error}</span>
                    {entry.request_body && <><strong>Request body</strong><pre className="wrap-anywhere whitespace-pre-wrap">{entry.request_body}</pre></>}
                    {entry.response_body && <><strong>Response body</strong><pre className="wrap-anywhere whitespace-pre-wrap">{entry.response_body}</pre></>}
                    {!entry.request_body && !entry.response_body && <span>No bodies captured.</span>}
                  </div>
                )}
              </div>
            )) : <p className="activity-empty">No requests were recorded.</p>}
          </TabsContent>
          <TabsContent value="pages" className="max-h-[550px] overflow-auto">
            {pages.length ? pages.map((entry, index) => (
              <button key={index} type="button" onClick={() => seek(entry.ts)} aria-pressed={selected === entry.ts} className="activity-row">
                <span className="flex items-center gap-2"><time className="activity-time">{clock(entry.ts - startedAt)}</time><strong className="truncate text-sm">{entry.title || "Page view"}</strong></span>
                <span className="wrap-anywhere font-mono text-xs">{entry.url}</span>
              </button>
            )) : <p className="activity-empty">No page views were recorded.</p>}
          </TabsContent>
        </Tabs>
      </section>
    </div>
  );
}

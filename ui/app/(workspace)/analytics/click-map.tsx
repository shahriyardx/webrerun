import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import type Player from "rrweb-player";
import { ArrowRight, Camera, EyeOff, Flame, ImageOff, Info, ScatterChart } from "lucide-react";
import "rrweb-player/dist/style.css";

import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { replayEvents } from "@/lib/replay-events";
import { cn } from "@/lib/utils";
import { clickedElementLink, heatColor, integer, percent, pictureTime, type ClickKind, type ClickMap } from "./metrics";
import { CardHead } from "./parts";

const RAMP = "linear-gradient(to right, rgb(59 130 246 / .5), #22c55e, #facc15, #f97316, #ef4444)";
const BLANK_PAGE = "linear-gradient(to right, color-mix(in srgb, var(--foreground) 5%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in srgb, var(--foreground) 5%, transparent) 1px, transparent 1px)";
const LAYERS = [
  { kind: "click", label: "Clicks", color: "#3b82f6", total: "clicks" },
  { kind: "rage_click", label: "Rage", color: "#ef4444", total: "rage" },
  { kind: "dead_click", label: "Dead", color: "#f59e0b", total: "dead" },
] as const;
// ponytail: one canvas per page; very tall pages are cut at the canvas height browsers allow.
const MAX_CANVAS = 16_000;
const stamp = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

type Picture =
  | { status: "loading" | "none" }
  | { status: "ready"; doc: Document; width: number; height: number; offset: number; taken: number };
type Box = { left: number; top: number; width: number; height: number };

/** The page picture with a heat or dot overlay, beside the totals and the most clicked elements. */
export function ClickMapView({ data, path, host, project, device, from }: {
  data: ClickMap; path: string; host: string; project: string; device: string; from?: string;
}) {
  const [layers, setLayers] = useState<Record<ClickKind, boolean>>({ click: true, rage_click: true, dead_click: false });
  const [mode, setMode] = useState<"heat" | "dots">("heat");
  const [picture, setPicture] = useState<Picture>({ status: data.snapshot ? "loading" : "none" });
  const [width, setWidth] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Rebuild the page from the snapshot session just before its click, then stretch the frame to the whole page.
  const snapshot = data.snapshot;
  useEffect(() => {
    const target = stage.current;
    if (!snapshot || !target) return;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 15_000);
    let instance: Player | undefined, gone = false;
    (async () => {
      try {
        const [response, { default: RRwebPlayer }] = await Promise.all([
          fetch(`/api/sessions/${project}/${snapshot.session}/events`, { cache: "no-store", signal: abort.signal }),
          import("rrweb-player"),
        ]);
        if (!response.ok) throw new Error("Replay request failed");
        const events = replayEvents(await response.json());
        const meta = events.find((event) => event.type === 4)?.data as { width?: number; height?: number } | undefined;
        if (abort.signal.aborted || events.length < 2 || !meta?.width || !meta.height) throw new Error("No page snapshot");
        instance = new RRwebPlayer({
          target,
          props: { width: meta.width, height: meta.height, events, autoPlay: false, showController: false, showWarning: false, UNSAFE_replayCanvas: false, mouseTail: false },
        });
        const { startTime, totalTime } = instance.getMetaData();
        const offset = pictureTime(startTime, snapshot.ts, totalTime);
        instance.goto(offset, false);
        const replayer = instance.getReplayer();
        const doc = replayer.iframe.contentDocument;
        if (!doc?.documentElement) throw new Error("No page document");
        const pageWidth = Number(replayer.iframe.width) || meta.width;
        const measure = () => {
          const height = Math.min(MAX_CANVAS, Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0, Number(replayer.iframe.height) || 0));
          replayer.iframe.height = String(height);
          doc.documentElement.scrollTop = 0;
          if (doc.body) doc.body.scrollTop = 0;
          return height;
        };
        const show = () => setPicture({ status: "ready", doc, width: pageWidth, height: measure(), offset, taken: snapshot.ts });
        show();
        // Images and fonts can still change the page height after the rebuild.
        setTimeout(() => { if (!abort.signal.aborted) show(); }, 1_000);
        clearTimeout(timer);
      } catch {
        if (!gone) setPicture({ status: "none" });
      }
    })();
    return () => {
      gone = true;
      clearTimeout(timer);
      abort.abort();
      instance?.getReplayer?.()?.destroy();
      instance?.$destroy();
    };
  }, [project, snapshot]);

  const ready = picture.status === "ready" ? picture : undefined;
  // The picture shrinks to fit the card, never grows past the recorded width.
  const scale = ready ? Math.min(1, (width || ready.width) / ready.width) : 1;
  const pageWidth = ready ? Math.round(ready.width * scale) : width;
  const pageHeight = ready ? Math.round(ready.height * scale) : Math.round(width * 1.25);

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context || !pageWidth || !pageHeight) return;
    const ratio = window.devicePixelRatio || 1;
    context.canvas.width = Math.round(pageWidth * Math.min(ratio, MAX_CANVAS / pageHeight));
    context.canvas.height = Math.round(pageHeight * Math.min(ratio, MAX_CANVAS / pageHeight));
    const sx = context.canvas.width / pageWidth, sy = context.canvas.height / pageHeight;
    context.setTransform(sx, 0, 0, sy, 0, 0);
    context.clearRect(0, 0, pageWidth, pageHeight);
    const shown = data.points.filter((point) => layers[point.kind]);
    const max = Math.max(1, ...shown.map((point) => point.n));
    if (mode === "dots") {
      for (const point of shown) {
        context.beginPath();
        context.arc(point.x * pageWidth, point.y * pageHeight, 3 + Math.min(5, Math.sqrt(point.n)), 0, 2 * Math.PI);
        context.fillStyle = LAYERS.find((layer) => layer.kind === point.kind)!.color + "d9";
        context.strokeStyle = "rgb(255 255 255 / .9)";
        context.lineWidth = 1.5;
        context.fill();
        context.stroke();
      }
      return;
    }
    const radius = 26;
    for (const point of shown) {
      const x = point.x * pageWidth, y = point.y * pageHeight;
      const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, `rgba(0,0,0,${0.12 + (0.6 * point.n) / max})`);
      gradient.addColorStop(1, "rgba(0,0,0,0)");
      context.fillStyle = gradient;
      context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    // Colour the accumulated intensity with the heat ramp.
    const image = context.getImageData(0, 0, context.canvas.width, context.canvas.height), px = image.data;
    for (let i = 0; i < px.length; i += 4) {
      const a = px[i + 3] / 255;
      if (!a) continue;
      const [R, G, B] = heatColor(Math.min(1, a * 1.2));
      px[i] = R; px[i + 1] = G; px[i + 2] = B; px[i + 3] = Math.round(Math.min(0.8, a * 1.3) * 255);
    }
    context.putImageData(image, 0, 0);
  }, [data.points, layers, mode, pageWidth, pageHeight]);

  /** Outline the element a list row names, when the picture has it. */
  const find = (selector: string) => {
    if (!ready || !selector) return;
    let element: Element | null = null;
    try { element = ready.doc.querySelector(selector); } catch { /* A recorded selector may not parse here. */ }
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const next = { left: rect.left * scale, top: rect.top * scale, width: rect.width * scale, height: rect.height * scale };
    setBox(next);
    viewport.current?.scrollTo({ top: Math.max(0, next.top - 120), behavior: "smooth" });
  };

  const deviceName = device === "mobile" ? "mobile" : "desktop";
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="overflow-hidden rounded-card bg-surface shadow-(--hairline)">
        <CardHead title={<>Clicks on <span className="font-mono font-semibold">{path}</span></>}
          sub={<><b className="font-semibold text-foreground">{integer.format(data.clicks)}</b> clicks from {integer.format(data.sessions)} {deviceName} sessions{host && <> · <span className="font-mono">{host}</span></>}</>}>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Layers">
            {LAYERS.map(({ kind, label, color, total }) => (
              <button key={kind} type="button" aria-pressed={layers[kind]} onClick={() => setLayers({ ...layers, [kind]: !layers[kind] })}
                className="inline-flex h-8 items-center gap-[7px] rounded-control bg-(--quiet-bg) pr-3 pl-2.5 text-[13px] font-medium text-muted-foreground shadow-(--quiet-ring) transition-shadow hover:shadow-(--quiet-hover) aria-pressed:text-foreground">
                <i aria-hidden className={cn("size-2.5 rounded-full", !layers[kind] && "opacity-35")}
                  style={{ background: color, boxShadow: layers[kind] ? `0 0 0 3px ${color}38` : undefined }} />
                {label}<small className="font-mono text-[11.5px] text-muted-foreground">{integer.format(data[total])}</small>
              </button>
            ))}
          </div>
          <div className="tabs-pill" role="group" aria-label="Click map style">
            {([["heat", "Heat", Flame], ["dots", "Dots", ScatterChart]] as const).map(([value, label, Icon]) => (
              <button key={value} type="button" className="tabs-pill-item" aria-pressed={mode === value}
                data-active={mode === value ? "" : undefined} onClick={() => setMode(value)}>
                <Icon className="size-4" /><span>{label}</span>
              </button>
            ))}
          </div>
        </CardHead>
        <div className="mx-[22px] mt-4 overflow-hidden rounded-menu bg-surface-box">
          <div ref={viewport} className="relative max-h-[620px] overflow-auto overscroll-contain">
            <div role="img" aria-label={"Clicks on the page " + path} className={cn("relative mx-auto", picture.status === "loading" && "animate-pulse")}
              style={{ width: pageWidth || undefined, height: pageHeight || 400, backgroundImage: ready ? undefined : BLANK_PAGE, backgroundSize: "5% 40px" }}>
              <div ref={stage} aria-hidden className={cn("click-picture absolute inset-0 overflow-hidden", !ready && "invisible")}
                style={{ "--picture-scale": scale } as React.CSSProperties} />
              <canvas ref={canvas} className="pointer-events-none absolute inset-0 size-full" />
              {box && <span aria-hidden className="pointer-events-none absolute rounded-item outline-2 outline-offset-2 outline-primary"
                style={{ left: box.left, top: box.top, width: box.width, height: box.height }} />}
            </div>
            <span className="pointer-events-auto sticky bottom-2.5 left-2.5 z-[3] mt-[-38px] mb-2.5 ml-2.5 inline-flex items-center gap-1.5 rounded-control bg-surface/90 px-2.5 py-1 text-[11.5px] font-medium text-muted-foreground shadow-(--hairline)">
              {picture.status === "loading" ? <span role="status" aria-label="Loading page picture" className="flex items-center gap-1.5"><Skeleton className="size-3.5 rounded-full" /><Skeleton className="h-2.5 w-40" /></span>
                : ready ? <><Camera className="size-3.5" />Page from a session on {stamp.format(ready.taken)} ·
                  <Link className="font-semibold text-primary hover:underline" to={`/sessions/${project}/${snapshot?.session}?t=${Math.round(ready.offset)}`}>Open replay</Link></>
                : <><ImageOff className="size-3.5" />Page picture not available · dots shown on a blank page</>}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 px-[22px] pt-3.5 pb-[18px] text-[12.5px] text-muted-foreground">
          <span>Fewer</span><span aria-hidden className="h-2 w-40 rounded-full" style={{ background: RAMP }} /><span>More clicks</span>
          <span className="ml-auto inline-flex items-center gap-1.5"><Info className="size-4" />Dots are placed by position on the whole page. Scroll to see more.</span>
        </div>
      </div>

      <div className="grid content-start gap-4">
        <section className="grid grid-cols-4 rounded-card bg-surface px-2 pt-3.5 pb-4 shadow-(--hairline)">
          {([[data.clicks, "Clicks", ""], [data.sessions, "Sessions", ""], [data.rage, "Rage", "text-destructive"], [data.dead, "Dead", "text-warning"]] as const).map(([value, label, tone]) => (
            <div key={label} className="border-l border-foreground/8 px-3.5 first:border-l-0">
              <b className={cn("block text-[22px] font-semibold tracking-[-0.02em] tabular-nums", tone)}>{integer.format(value)}</b>
              <small className="text-xs text-muted-foreground">{label}</small>
            </div>
          ))}
        </section>

        <section className="overflow-hidden rounded-card bg-surface shadow-(--hairline)">
          <CardHead title="Most clicked elements" sub="By visible text and selector · hover to find on page" />
          <ol className="grid gap-0.5 px-2.5 pt-2 pb-2.5">
            {data.elements.map((element, i) => {
              const href = clickedElementLink({ project, from }, path, element);
              const row = (
                <>
                  <span className={cn("grid size-6 place-items-center rounded-full bg-surface-high text-[11.5px] font-bold", i === 0 && "bg-primary text-primary-foreground")}>{i + 1}</span>
                  <span className="min-w-0">
                    {element.text ? <b className="block truncate text-[13.5px] font-semibold">{element.text}</b>
                      : <b className="block truncate text-[13.5px] font-medium text-muted-foreground italic">No text (form field)</b>}
                    <code className="block truncate font-mono text-[11.5px] text-muted-foreground">{element.selector || element.tag}</code>
                  </span>
                  <span className="text-right font-semibold tabular-nums">
                    {integer.format(element.clicks)}<small className="block text-xs font-medium text-muted-foreground">{percent(element.clicks, data.clicks)}%</small>
                  </span>
                  {(element.rage > 0 || element.dead > 0 || href) && (
                    <span className="col-span-2 col-start-2 flex items-center gap-1.5">
                      {element.rage > 0 && <Badge variant="destructive">{element.rage} rage</Badge>}
                      {element.dead > 0 && <Badge variant="warning">{element.dead} dead</Badge>}
                      {href && <span className="ml-auto hidden items-center gap-0.5 text-xs font-semibold text-primary group-hover/el:inline-flex group-focus-visible/el:inline-flex">Find sessions<ArrowRight className="size-[15px]" /></span>}
                    </span>
                  )}
                </>
              );
              const className = "group/el grid grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-item px-2.5 py-[9px] transition-colors hover:bg-surface-box";
              const hover = { onMouseEnter: () => find(element.selector), onFocus: () => find(element.selector), onMouseLeave: () => setBox(null), onBlur: () => setBox(null) };
              return (
                <li key={i}>
                  {href ? <Link to={href} title="Find sessions where this was clicked" className={className} {...hover}>{row}</Link>
                    : <div className={className} {...hover}>{row}</div>}
                </li>
              );
            })}
          </ol>
          <p className="mx-3 mb-3 flex items-start gap-2 rounded-control bg-surface-box px-3 py-2.5 text-[12.5px] text-muted-foreground">
            <EyeOff className="mt-px size-4 shrink-0" />Clicks inside masked or blocked parts are not saved. Clicks on form fields are saved without text.
          </p>
        </section>
      </div>
    </div>
  );
}

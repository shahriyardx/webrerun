import type { PageView, Signal } from "@/lib/models";

// https://web.dev/articles/defining-core-web-vitals-thresholds
const vitals = {
  lcp: { name: "Largest Contentful Paint", good: 2500, poor: 4000 },
  cls: { name: "Cumulative Layout Shift", good: 0.1, poor: 0.25 },
  inp: { name: "Interaction to Next Paint", good: 200, poor: 500 },
};

type WebVital = Extract<Signal, { kind: keyof typeof vitals }>;
type Visit = { page: PageView; measurements: Map<WebVital["kind"], WebVital> };

export function isWebVital(signal: Signal): signal is WebVital {
  return Object.hasOwn(vitals, signal.kind);
}

export function vitalValue({ kind, value }: WebVital): string {
  if (kind === "cls") return value.toLocaleString("en", { maximumFractionDigits: 4 });
  if (kind === "lcp") return value < 1000 ? Math.round(value) + " ms" : (value / 1000).toLocaleString("en", { maximumFractionDigits: 2 }) + " s";
  return value.toLocaleString("en", { maximumFractionDigits: 1 }) + " ms";
}

export function vitalGood(measurement: WebVital) {
  return measurement.value <= vitals[measurement.kind].good;
}

function vitalRating({ kind, value }: WebVital) {
  if (value <= vitals[kind].good) return { label: "Good", color: "bg-success" };
  if (value > vitals[kind].poor) return { label: "Poor", color: "bg-destructive" };
  return { label: "Needs improvement", color: "bg-warning" };
}

export function pageVisits(pages: PageView[], measurements: WebVital[]): Visit[] {
  const visits = pages.map((page) => ({ page, measurements: new Map<WebVital["kind"], WebVital>() }));
  const byPage = new Map<number | string, Visit>(visits.map((visit) => [visit.page.ts, visit]));

  for (const measurement of measurements) {
    const key = measurement.page_ts || measurement.url;
    let visit = byPage.get(key);
    if (!visit) {
      visit = {
        page: { ts: measurement.page_ts || measurement.ts, url: measurement.url, title: "" },
        measurements: new Map(),
      };
      byPage.set(key, visit);
      visits.push(visit);
    }
    const previous = visit.measurements.get(measurement.kind);
    if (!previous || previous.ts <= measurement.ts) visit.measurements.set(measurement.kind, measurement);
  }
  return visits.sort((a, b) => a.page.ts - b.page.ts);
}

/** One small chip per Web Vital, under the page row; the dot shows the rating. */
export function PageWebVitals({ visit, selected, seek }: {
  visit: Visit;
  selected: number | null;
  seek: (ts: number) => void;
}) {
  if (!visit.measurements.size) return null;
  const pageName = visit.page.title || visit.page.url || "page view";

  return (
    <div className="-mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 pr-4 pb-2 pl-[65px]" role="group" aria-label={"Web Vitals for " + pageName}>
      {(Object.keys(vitals) as WebVital["kind"][]).map((kind) => {
        const measurement = visit.measurements.get(kind);
        if (!measurement) return null;
        const { color, label } = vitalRating(measurement);

        return (
          <button
            key={kind}
            type="button"
            onClick={() => seek(measurement.ts)}
            aria-pressed={selected === measurement.ts}
            title={vitals[kind].name + ": " + label}
            className="inline-flex items-center gap-1.5 rounded-item text-[11.5px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 aria-pressed:text-foreground"
          >
            <span className={"size-1.5 rounded-full " + color} aria-hidden />
            <abbr title={vitals[kind].name} className="font-medium no-underline">{kind.toUpperCase()}</abbr>
            <span className="font-mono tabular-nums">{vitalValue(measurement)}</span>
            <span className="sr-only">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

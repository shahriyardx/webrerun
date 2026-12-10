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
  if (kind === "lcp") return (value / 1000).toLocaleString("en", { maximumFractionDigits: 3 }) + " s";
  return value.toLocaleString("en", { maximumFractionDigits: 1 }) + " ms";
}

function vitalRating({ kind, value }: WebVital) {
  if (value <= vitals[kind].good) return { label: "Good", color: "text-success" };
  if (value > vitals[kind].poor) return { label: "Poor", color: "text-destructive" };
  return { label: "Needs improvement", color: "text-warning" };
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

export function PageWebVitals({ visit, selected, seek }: {
  visit: Visit;
  selected: number | null;
  seek: (ts: number) => void;
}) {
  if (!visit.measurements.size) return null;
  const pageName = visit.page.title || visit.page.url || "page view";

  return (
    <div className="mr-4 mb-2.5 ml-[58px] rounded-xl bg-surface-box p-1" role="group" aria-label={"Web Vitals for " + pageName}>
      <h3 className="px-2 pt-1 pb-0.5 text-[11.5px] font-medium text-muted-foreground">Web Vitals</h3>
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
            className="grid w-full grid-cols-[36px_1fr_auto] items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-accent focus-visible:outline-2 aria-pressed:bg-accent"
          >
            <abbr title={vitals[kind].name} className="font-semibold no-underline">{kind.toUpperCase()}</abbr>
            <span className="font-mono tabular-nums">{vitalValue(measurement)}</span>
            <span className={"inline-flex items-center gap-1.5 font-medium before:size-[7px] before:rounded-full before:bg-current " + color}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { gunzipSync } from "node:zlib";
import { expect, test } from "vitest";

const script = readFileSync(new URL("../../web/recorder/recorder.js", import.meta.url), "utf8");
const origin = "https://example.test";

type Signal = { kind: string; ts: number; page_ts?: number; url?: string; name?: string; value?: number; properties?: Record<string, unknown>;
  x?: number; y?: number; selector?: string; tag?: string };
type Metadata = { pages: { ts: number; url: string }[]; logs?: { level: string; message: string }[]; signals?: Signal[]; consent?: boolean; capture_trigger?: boolean };
type Metric = { name: "LCP" | "CLS" | "INP"; value: number; navigationType: string; navigationURL?: string; navigationStartTime?: number };

function fixture(sampleRate = 100, rules = {}) {
  const sent: Metadata[] = [];
  const requests: { url: URL; headers: Headers }[] = [];
  const ticks = new Map<number, () => void>();
  const timers = new Map<number, { at: number; callback: () => void }>();
  const listeners = new Map<string, (event: object) => void>();
  const reports = new Map<string, (data: Metric) => void>();
  const mutations = new Set<() => void>();
  const start = Date.now();
  let now = start;
  let timerID = 0;
  const address = new URL(origin + "/?token=private");
  const document = { currentScript: { src: origin + "/r.js", dataset: { key: "k" } }, body: {}, title: "Fixture", visibilityState: "visible",
    documentElement: { scrollWidth: 1000, scrollHeight: 2000 } };
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
    get length() { return store.size; },
    key: (index: number) => [...store.keys()][index],
  };
  let releaseConfig!: () => void;
  const configReady = new Promise<void>((resolve) => { releaseConfig = resolve; });
  const register = (name: string) => (report: (data: Metric) => void) => reports.set(name, report);
  const context = {
    fetch: async (input: string, init?: RequestInit) => {
      const url = new URL(input, origin);
      if (url.pathname === "/v1/config") {
        await configReady;
        return Response.json({ idle_minutes: 5, sample_rate: sampleRate, mask_inputs: true, network_bodies: false, ...rules });
      }
      else requests.push({ url, headers: new Headers(init?.headers) });
      if (url.pathname === "/v1/ingest") {
        const bytes = Buffer.from(await (init!.body as Blob).arrayBuffer());
        sent.push(JSON.parse(gunzipSync(bytes.subarray(0, Number(url.searchParams.get("m")))).toString()));
      }
      return new Response(null, { status: 202 });
    },
    Blob, CompressionStream, Error, Response, Request, Headers, TextDecoder, URL, URLSearchParams, crypto, queueMicrotask,
    Date: class extends Date { static now() { return now; } },
    performance: { now: () => now - start },
    console: { error: (...args: unknown[]) => void args }, navigator: {}, localStorage: storage, sessionStorage: storage,
    screen: { width: 1440, height: 900 }, document, location: address, scrollX: 0, scrollY: 380,
    history: { pushState(_data: unknown, _title: string, url: string) { address.href = new URL(url, address).href; }, replaceState() {} },
    XMLHttpRequest: class {}, rrwebRecord: { record: () => () => {} },
    webVitals: { onLCP: register("LCP"), onCLS: register("CLS"), onINP: register("INP") },
    addEventListener: (name: string, callback: (event: object) => void) => listeners.set(name, callback),
    MutationObserver: class {
      constructor(private readonly callback: () => void) {}
      observe() { mutations.add(this.callback); }
      disconnect() { mutations.delete(this.callback); }
    },
    setInterval: (callback: () => void, delay: number) => ticks.set(delay, callback),
    setTimeout: (callback: () => void, delay: number) => { timers.set(++timerID, { at: now + delay, callback }); return timerID; },
    clearTimeout: (id: number) => { timers.delete(id); },
    webrerun: undefined as undefined | {
      track: (name: string, properties?: object) => void;
      consent: (granted: boolean) => void;
      identify: (user: { id: string }) => void;
    },
  };
  runInNewContext(script, { ...context, window: context });
  return {
    sent, context, requests, store,
    async start() { releaseConfig(); await expect.poll(() => ticks.has(10_000)).toBe(true); },
    track: (name: string, properties?: object) => context.webrerun?.track?.(name, properties),
    flush: () => ticks.get(10_000)!(),
    signalRows: () => sent.flatMap((batch) => batch.signals ?? []),
    frustration: () => sent.flatMap((batch) => batch.signals ?? []).filter((signal) => signal.kind !== "click"),
    click: (target: object, options = {}) => listeners.get("click")?.({ target, composedPath: () => [target], isTrusted: true, detail: 1, button: 0, clientX: 10, clientY: 20, ...options }),
    mutate: () => Array.from(mutations).forEach((notify) => notify()),
    advance(ms: number) {
      now += ms;
      for (const [id, task] of timers) {
        if (task.at <= now) { timers.delete(id); task.callback(); }
      }
    },
    emit: (name: string, event: object) => listeners.get(name)?.(event),
    report: (metric: Metric) => reports.get(metric.name)?.(metric),
  };
}

type Fake = { nodeType: 1; isConnected: true; tagName: string; id: string; classList: string[]; innerText: string; textContent: string;
  parentElement: Fake | null; isContentEditable: boolean; matches(list: string): boolean; getAttribute(name: string): string | null;
  querySelector(list: string): object | null };

/** A fake element; selector is the one rule from the recorder's lists it matches, such as "button" or ".wr-mask". */
function element(selector = "button", props: Partial<Fake> & { attributes?: Record<string, string>; hidden?: string } = {}): Fake {
  const { attributes = {}, hidden, ...rest } = props;
  const tag = /^[a-z]+$/.test(selector) ? selector : "div";
  return {
    nodeType: 1, isConnected: true, tagName: tag.toUpperCase(), id: "", classList: [], innerText: "", textContent: rest.innerText ?? "",
    parentElement: null, isContentEditable: false, ...rest,
    matches: (list: string) => list.split(/,\s*/).includes(selector),
    getAttribute: (name: string) => attributes[name] ?? null,
    querySelector: (list: string) => (hidden && list.split(/,\s*/).includes(hidden) ? {} : null),
  };
}

test("tracks primitive custom events before config and sends a later signal-only batch", async () => {
  const tab = fixture();
  tab.track("checkout_started", { plan: "pro", quantity: 2, trial: false, referrer: null, nested: { pii: "email" }, access_token: "secret" });
  tab.track(" ", { plan: "skip" });
  await tab.start();
  tab.flush();
  await expect.poll(() => tab.sent.length).toBe(1);
  expect(tab.sent[0].signals).toMatchObject([{ kind: "custom_event", name: "checkout_started", properties: { plan: "pro", quantity: 2, trial: false, referrer: null } }]);
  expect(tab.sent[0].signals?.[0].properties).toEqual({ plan: "pro", quantity: 2, trial: false, referrer: null });

  tab.track("checkout.finished");
  tab.flush();
  await expect.poll(() => tab.sent.length).toBe(2);
  expect(tab.sent[1].pages).toEqual([]);
  expect(tab.sent[1].signals).toMatchObject([{ kind: "custom_event", name: "checkout.finished" }]);
});

test("ignores queued signals in an unsampled session", async () => {
  const tab = fixture(0);
  tab.track("before_config");
  await tab.start();
  tab.track("after_config");
  tab.flush();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(tab.sent).toEqual([]);
});

test("classifies a repeated click burst once and gives it the clicked element", async () => {
  const tab = fixture();
  await tab.start();
  const target = element();
  for (let click = 0; click < 4; click++) {
    tab.click(target);
    tab.advance(120);
  }
  tab.advance(1_500);
  tab.flush();
  await expect.poll(() => tab.sent.length).toBe(1);
  expect(tab.frustration()).toEqual([{ kind: "rage_click", ts: expect.any(Number), url: origin + "/?token=REDACTED", x: 0.01, y: 0.2,
    name: "", selector: "button", tag: "button" }]);
  expect(tab.signalRows().filter((signal) => signal.kind === "click")).toHaveLength(4);
});

test("collects a dead click only after observing no page response", async () => {
  const tab = fixture();
  await tab.start();
  const target = element();
  tab.click(target);
  tab.mutate();
  tab.advance(1_500);
  tab.click(target);
  await tab.context.fetch("/submit");
  tab.advance(1_500);
  tab.click(target);
  tab.context.history.pushState({}, "", "/next");
  tab.advance(1_500);
  tab.click(element(".wr-mask"));
  tab.advance(1_500);
  tab.click(element(".wr-block"));
  tab.advance(1_500);
  tab.click(target, { isTrusted: false });
  tab.advance(1_500);
  tab.click(element("p"));
  tab.advance(1_500);
  tab.click(target);
  tab.advance(1_500);
  tab.flush();
  await expect.poll(() => tab.sent.length).toBe(1);
  expect(tab.frustration()).toEqual([expect.objectContaining({ kind: "dead_click", selector: "button", tag: "button" })]);
});

test("records what each click hit, without text from fields or masked parts", async () => {
  const tab = fixture();
  await tab.start();
  const form = element("form", { id: "checkout form" });
  const row = element("div", { classList: ["row", "wide", "third"], parentElement: form });
  const buy = element("button", { innerText: "  Add\n   to   cart  ", classList: ["btn", "primary"], parentElement: row });
  const icon = element("span", { parentElement: buy });
  tab.click(icon, { composedPath: () => [icon, buy, row, form], clientX: 250, clientY: 20 });
  tab.click(element("button", { innerText: "x".repeat(300) }));
  tab.click(element("button", { attributes: { "aria-label": "Close dialog" } }));
  tab.click(element("button", { innerText: "Hi Maya Lee", hidden: ".wr-mask" }));
  tab.click(element("input", { innerText: "typed secret" }));
  tab.click(element("div", { innerText: "draft text", isContentEditable: true }));
  const masked = element(".wr-mask");
  const inside = element("button", { innerText: "Maya Lee", parentElement: masked });
  tab.click(inside, { composedPath: () => [inside, masked] });
  tab.click(element(".wr-block"));
  tab.advance(1_500);
  tab.flush();
  await expect.poll(() => tab.sent.length).toBe(1);
  const clicks = tab.signalRows().filter((signal) => signal.kind === "click");
  expect(clicks[0]).toEqual({ kind: "click", ts: expect.any(Number), url: origin + "/?token=REDACTED", x: 0.25, y: 0.2,
    name: "Add to cart", selector: "form#checkout\\ form > div.row.wide > button.btn.primary", tag: "button" });
  expect(clicks.slice(1).map((click) => [click.name, click.tag])).toEqual([
    ["x".repeat(100), "button"], ["Close dialog", "button"], ["", "button"], ["", "input"], ["", "div"],
  ]);
});

test("joins late native metrics to the right page visit and sends the latest value per metric", async () => {
  const tab = fixture();
  await tab.start();
  tab.advance(50);
  tab.context.history.pushState({}, "", "/checkout?auth=private");
  tab.advance(50);
  tab.context.history.pushState({}, "", "/cart");
  tab.advance(50);
  tab.context.history.pushState({}, "", "/checkout?auth=private");

  tab.report({ name: "LCP", value: 550, navigationType: "navigate", navigationURL: origin + "/?token=private" });
  tab.report({ name: "LCP", value: 660, navigationType: "navigate", navigationURL: origin + "/?token=private" });
  tab.report({ name: "INP", value: 521, navigationType: "soft-navigation", navigationURL: origin + "/checkout?auth=private", navigationStartTime: 40 });
  tab.report({ name: "CLS", value: 0, navigationType: "soft-navigation", navigationURL: origin + "/checkout?auth=private", navigationStartTime: 140 });
  tab.flush();

  await expect.poll(() => tab.sent.length).toBe(1);
  const [first, checkout, , secondCheckout] = tab.sent[0].pages;
  expect(checkout.ts).not.toBe(secondCheckout.ts);
  expect(tab.signalRows()).toEqual([
    { kind: "lcp", ts: expect.any(Number), page_ts: first.ts, url: origin + "/?token=REDACTED", value: 660 },
    { kind: "inp", ts: expect.any(Number), page_ts: checkout.ts, url: origin + "/checkout?auth=REDACTED", value: 521 },
    { kind: "cls", ts: expect.any(Number), page_ts: secondCheckout.ts, url: origin + "/checkout?auth=REDACTED", value: 0 },
  ]);
});

test("recording rules require consent, identity and an allowed page before storing data", async () => {
  const tab = fixture(100, { require_consent: true, require_identity: true, path_prefixes: ["/checkout"] });
  await tab.start();
  tab.context.webrerun?.consent(true);
  tab.context.webrerun?.identify({ id: "visitor" });
  tab.flush();
  expect(tab.store.size).toBe(0);
  tab.context.history.pushState({}, "", "/checkout/confirm");
  tab.track("allowed_action");
  tab.flush();
  await expect.poll(() => tab.sent.length).toBe(1);
  expect(tab.sent[0]).toMatchObject({ consent: true, signals: [{ name: "allowed_action" }] });
  tab.context.webrerun?.consent(false);
  tab.track("after_revoke");
  tab.flush();
  expect(tab.store.size).toBe(0);
  expect(tab.signalRows().map((row) => row.name)).toEqual(["allowed_action"]);
});

test("error-only capture uploads the rolling metadata only after an error", async () => {
  const tab = fixture(100, { recording_mode: "on_error" });
  await tab.start();
  tab.track("expired");
  tab.flush();
  tab.advance(61_000);
  tab.track("recent");
  tab.flush();
  expect(tab.sent).toEqual([]);
  tab.context.console.error("Trigger capture");
  await expect.poll(() => tab.sent.length).toBe(1);
  expect(tab.sent[0].capture_trigger).toBe(true);
  expect(tab.signalRows().map((row) => row.name)).toEqual(["recent"]);
});

test("backend correlation preserves headers and scopes the session ID to the site origin", async () => {
  const tab = fixture(100, { backend_session_header: true });
  await tab.start();
  await tab.context.fetch(origin + "/api/orders", { headers: { "X-App": "current" } });
  await tab.context.fetch("https://external.test/api");
  expect(tab.requests[0].headers.get("X-WebRerun-Session-ID")).toMatch(/^[a-f0-9]{32}$/);
  expect(tab.requests[0].headers.get("X-App")).toBe("current");
  expect(tab.requests[1].headers.has("X-WebRerun-Session-ID")).toBe(false);
});

const frame = "https://example.test/app.js:1:2096";
function browserError(name: string, message: string, stack: string | undefined) {
  return Object.assign(new Error(message), { name, stack });
}

test.each([
  ["Chrome", browserError("TypeError", "cart failed", "TypeError: cart failed\n    at a (" + frame + ")"), "TypeError: cart failed\n    at a (" + frame + ")"],
  ["Chrome, name set after creation", browserError("TRPCClientError", "cart failed", "Error: cart failed\n    at a (" + frame + ")"), "TRPCClientError: cart failed\n    at a (" + frame + ")"],
  ["Chrome, no frames", browserError("TRPCClientError", "cart failed", "Error: cart failed"), "TRPCClientError: cart failed"],
  ["Firefox", browserError("TypeError", "cart failed", "a@" + frame + "\nb@" + frame + "\n"), "TypeError: cart failed\na@" + frame + "\nb@" + frame],
  ["Safari", browserError("TypeError", "cart failed", "a@" + frame + "\nglobal code@" + frame), "TypeError: cart failed\na@" + frame + "\nglobal code@" + frame],
  ["no message", browserError("Error", "", "a@" + frame), "Error\na@" + frame],
  ["no stack", browserError("RangeError", "too big", undefined), "RangeError: too big"],
])("errors keep their name and message once, then the stack: %s", async (_browser, error, expected) => {
  const tab = fixture();
  await tab.start();
  tab.context.console.error("save failed:", error);
  tab.emit("error", { error, message: "ignored" });
  tab.emit("unhandledrejection", { reason: error });
  tab.flush();
  await expect.poll(() => tab.sent.length).toBe(1);
  expect(tab.sent[0].logs?.map((log) => log.message)).toEqual(["save failed: " + expected, expected, expected]);
});

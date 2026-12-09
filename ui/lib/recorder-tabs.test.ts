import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";

const script = readFileSync(new URL("../../web/recorder/recorder.js", import.meta.url), "utf8");
const origin = "https://example.test";

function memoryStorage(storage = new Map<string, string>()) {
  return {
    storage,
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    get length() { return storage.size; },
    key: (index: number) => [...storage.keys()][index],
  };
}

type Batch = { session: string; seq: number };

function openTab(localStorage: ReturnType<typeof memoryStorage>, hold?: (batch: Batch) => Promise<Response> | undefined) {
  const ticks = new Map<number, () => void>();
  const listeners = new Map<string, (event?: object) => void>();
  const fetched: Batch[] = [];
  const beaconed: Batch[] = [];
  const tab = { emit: (() => {}) as (event: object) => void, ticks, listeners, fetched, beaconed, document: { visibilityState: "visible" } as Record<string, unknown> };
  const batch = (address: string) => {
    const url = new URL(address);
    return { session: url.searchParams.get("s")!, seq: Number(url.searchParams.get("n")) };
  };
  const context = {
    fetch: async (address: string) => {
      const url = new URL(address);
      if (url.pathname === "/v1/config") {
        return Response.json({ idle_minutes: 5, sample_rate: 100, mask_inputs: true, network_bodies: false });
      }
      fetched.push(batch(address));
      return hold?.(batch(address)) ?? new Response(null, { status: 202 });
    },
    Blob, CompressionStream, Response, Request, Headers, TextDecoder, URL, URLSearchParams, crypto,
    console: {}, localStorage, sessionStorage: memoryStorage(), screen: { width: 1440, height: 900 },
    navigator: { sendBeacon: (address: string) => { beaconed.push(batch(address)); return true; } },
    location: new URL(origin + "/"), history: { pushState() {}, replaceState() {} }, XMLHttpRequest: class {},
    document: Object.assign(tab.document, { currentScript: { src: origin + "/r.js", dataset: { key: "k" } }, title: "Fixture" }),
    rrwebRecord: { record({ emit }: { emit: (event: object) => void }) { tab.emit = emit; return () => {}; } },
    addEventListener: (name: string, listener: (event?: object) => void) => listeners.set(name, listener),
    setInterval: (callback: () => void, delay: number) => ticks.set(delay, callback),
  };
  runInNewContext(script, { ...context, window: context });
  return tab;
}

test("a hidden page beacons queued batches in order while a send is still in flight", async () => {
  let release = () => {};
  const tab = openTab(memoryStorage(), () => new Promise((resolve) => { release = () => resolve(new Response(null, { status: 202 })); }));
  await expect.poll(() => tab.ticks.has(10_000)).toBe(true);

  tab.emit({ type: 3, timestamp: Date.now(), data: {} });
  tab.ticks.get(10_000)!();
  await expect.poll(() => tab.fetched.length).toBe(1);
  tab.emit({ type: 3, timestamp: Date.now(), data: {} });
  tab.ticks.get(10_000)!();
  await new Promise((resolve) => setTimeout(resolve, 50));

  tab.document.visibilityState = "hidden";
  tab.listeners.get("visibilitychange")!();
  // Batch numbers advance by the number of records, so only the order is fixed.
  expect(tab.beaconed.map((batch) => batch.seq)).toEqual([0, 2]);

  tab.emit({ type: 3, timestamp: Date.now(), data: {} });
  tab.listeners.get("pagehide")!();
  await expect.poll(() => tab.beaconed.map((batch) => batch.seq)).toEqual([0, 2, 3]);
  release();
});

test("a tab that lost its session to another tab never reuses a batch number and moves to a new session", async () => {
  const shared = memoryStorage();
  const first = openTab(shared);
  await expect.poll(() => first.ticks.has(10_000)).toBe(true);
  first.emit({ type: 2, timestamp: Date.now(), data: {} });
  first.ticks.get(10_000)!();
  await expect.poll(() => first.fetched.length).toBe(1);

  // The first tab's timers are throttled while hidden, so its lock goes stale and a new tab takes the session.
  first.emit({ type: 3, timestamp: Date.now(), data: {} });
  const session = first.fetched[0].session;
  shared.setItem("wr_lock:" + session, JSON.stringify({ owner: "throttled", at: Date.now() - 60_000 }));
  const second = openTab(shared);
  await expect.poll(() => second.ticks.has(10_000)).toBe(true);
  second.emit({ type: 2, timestamp: Date.now(), data: {} });

  first.ticks.get(10_000)!();
  await expect.poll(() => first.fetched.length).toBe(2);
  second.ticks.get(10_000)!();
  await expect.poll(() => second.fetched.length).toBe(1);

  const batches = [...first.fetched, ...second.fetched];
  expect(batches.every((batch) => batch.session === session)).toBe(true);
  expect(new Set(batches.map((batch) => batch.seq)).size).toBe(3);

  first.listeners.get("pointerdown")!();
  first.emit({ type: 2, timestamp: Date.now(), data: {} });
  first.ticks.get(10_000)!();
  await expect.poll(() => first.fetched.length).toBe(3);
  expect(first.fetched[2].session).not.toBe(session);
});

test("prepares the next batch without sending and beacons it synchronously on close", async () => {
  const tab = openTab(memoryStorage());
  await expect.poll(() => tab.ticks.has(10_000)).toBe(true);
  tab.emit({ type: 2, timestamp: Date.now(), data: {} });
  tab.ticks.get(2000)!();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(tab.fetched).toEqual([]);
  tab.listeners.get("pagehide")!();
  expect(tab.beaconed).toHaveLength(1);
});

test("keeps the session of a hidden tab between throttled heartbeats", async () => {
  const storage = memoryStorage();
  const first = openTab(storage);
  await expect.poll(() => first.ticks.has(10_000)).toBe(true);
  const id = JSON.parse(storage.getItem("wr_last")!);
  first.document.visibilityState = "hidden";
  first.listeners.get("visibilitychange")!();
  const lockKey = "wr_lock:" + id;
  const lock = JSON.parse(storage.getItem(lockKey)!);
  storage.setItem(lockKey, JSON.stringify({ ...lock, at: Date.now() - 60_000 }));
  const next = openTab(storage);
  await expect.poll(() => next.ticks.has(10_000)).toBe(true);
  expect(JSON.parse(storage.getItem("wr_last")!)).not.toBe(id);
});

test("a visibility event after pagehide does not recreate a released lock", async () => {
  const storage = memoryStorage();
  const tab = openTab(storage);
  await expect.poll(() => tab.ticks.has(10_000)).toBe(true);
  const id = JSON.parse(storage.getItem("wr_last")!);
  tab.listeners.get("pagehide")!();
  tab.document.visibilityState = "hidden";
  tab.listeners.get("visibilitychange")!();
  expect(storage.getItem("wr_lock:" + id)).toBeNull();
});

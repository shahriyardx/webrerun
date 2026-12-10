import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { gunzipSync } from "node:zlib";
import { expect, test } from "vitest";

const script = readFileSync(new URL("../../web/recorder/recorder.js", import.meta.url), "utf8");

test("splits highly compressible batches at the decompressed limits and redacts replay URLs", async () => {
  const origin = "https://example.test";
  const project = "123456789012123456789012";
  const ticks = new Map<number, () => void>();
  const storage = new Map<string, string>();
  const memory = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    get length() { return storage.size; },
    key: (index: number) => [...storage.keys()][index],
  };
  const sent: { metaBytes: number; requests: number; events: string; signals: { name: string }[]; seq: number; capturesRequestBody: boolean }[] = [];
  const text = "a".repeat(10_000);
  const fetch = async (address: string | Request, init?: RequestInit) => {
    const url = address instanceof Request ? new URL(address.url) : new URL(address, origin);
    if (address instanceof Request) await address.text();
    if (url.pathname === "/v1/config") {
      return Response.json({ idle_minutes: 5, sample_rate: 100, mask_inputs: true, network_bodies: true });
    }
    if (url.pathname === "/v1/ingest") {
      const body = Buffer.from(await (init?.body as Blob).arrayBuffer());
      const length = Number(url.searchParams.get("m"));
      const meta = gunzipSync(body.subarray(0, length));
      const { network, signals = [] } = JSON.parse(meta.toString());
      sent.push({
        metaBytes: meta.length,
        requests: network.length,
        capturesRequestBody: network.some((entry: { request_body: string }) => entry.request_body === "text from a Request"),
        events: gunzipSync(body.subarray(length)).toString(),
        signals,
        seq: Number(url.searchParams.get("n")),
      });
      return new Response(null, { status: 202 });
    }
    return new Response(text, { headers: { "Content-Type": "text/plain" } });
  };

  const context = {
    fetch, Blob, CompressionStream, Response, Request, Headers, TextDecoder, URL, URLSearchParams,
    crypto, console: {}, localStorage: memory, sessionStorage: memory,
    screen: { width: 1440, height: 900 }, navigator: {},
    location: new URL(origin + "/?token=secret-from-snapshot"),
    document: { currentScript: { src: origin + "/r.js", dataset: { key: project } }, title: "Test fixture" },
    history: { pushState() {}, replaceState() {} },
    XMLHttpRequest: class MockXHR {},
    rrwebRecord: {
      record({ emit }: { emit: (event: object) => void }) {
        emit({ type: 4, timestamp: Date.now(), data: { href: origin + "/?token=secret-from-snapshot" } });
        emit({ type: 2, timestamp: Date.now(), data: { node: { attributes: { href: "/?auth=secret-from-dom" } } } });
        return () => {};
      },
    },
    addEventListener() {},
    setInterval: (callback: () => void, delay: number) => ticks.set(delay, callback),
    webrerun: undefined as undefined | { track: (name: string) => void },
  };
  runInNewContext(script, { ...context, window: context });
  await expect.poll(() => ticks.has(10_000)).toBe(true);

  for (let offset = 0; offset < 900; offset += 25) {
    await Promise.all(Array.from({ length: 25 }, async () => {
      const response = await context.fetch(origin + "/fixture", { method: "POST", body: text, headers: { "Content-Type": "text/plain" } });
      await response.text();
    }));
  }
  const request = new Request(origin + "/fixture", {
    method: "POST", body: "text from a Request", headers: { "Content-Type": "text/plain" },
  });
  await (await context.fetch(request)).text();
  context.webrerun?.track?.("one");
  context.webrerun?.track?.("two");
  await new Promise((resolve) => setTimeout(resolve, 50));
  ticks.get(10_000)?.();
  await expect.poll(() => sent.reduce((total, batch) => total + batch.requests + batch.signals.length, 0), { timeout: 5_000 }).toBe(903);
  expect(sent.reduce((total, batch) => total + batch.requests, 0)).toBe(901);
  expect(sent.flatMap((batch) => batch.signals.map((signal) => signal.name))).toEqual(["one", "two"]);
  expect(new Set(sent.map((batch) => batch.seq)).size).toBe(sent.length);
  expect(sent.some((batch) => batch.capturesRequestBody)).toBe(true);
  expect(sent.length).toBeGreaterThan(1);
  expect(sent.every((batch) => batch.metaBytes <= 16 * 1024 * 1024)).toBe(true);
  const events = sent.map((batch) => batch.events).join("");
  expect(events).toContain("token=REDACTED");
  expect(events).toContain("auth=REDACTED");
  expect(events).not.toContain("secret-from-");
}, 10_000);

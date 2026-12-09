(() => {
  "use strict";

  const script = document.currentScript;
  const key = script?.dataset.key;
  const record = window.rrwebRecord?.record;
  if (!key || !record || !window.CompressionStream || !window.fetch || window.webrerun) return;

  const base = new URL(script.src).origin;
  const nativeFetch = window.fetch.bind(window);
  const nativeBeacon = navigator.sendBeacon?.bind(navigator);
  const tabKey = "wr_tab:" + key;
  const owner = randomID();
  const bodyLimit = 10_000;
  const maxBatchBytes = 5 * 1024 * 1024;
  const maxMetaBytes = 16 * 1024 * 1024;
  const maxEventBytes = 64 * 1024 * 1024;
  const secretName = /pass|token|secret|key|auth|session|code|sig/i;
  const activityEvents = ["pointerdown", "keydown", "input", "scroll", "touchstart"];
  let user = shortUser(window.webrerunUser);
  let state, config, stopRecording, lastSaved = 0;
  let captured = emptyBatch();
  let queue = [];
  let sending = false;
  let pageAway = false;

  window.webrerun = {
    identify(identity) {
      user = shortUser(identity);
      if (!state) return;
      state.user = user;
      saveSession();
      if (state.sample) captured.dirty = true;
    },
  };

  start().catch(() => { /* Recording must not interfere with the host page. */ });

  async function start() {
    await refreshConfig();
    if (!config) return;
    await claimSession();
    patchHistory();
    patchConsole();
    patchFetch();
    patchXHR();

    for (const event of activityEvents) {
      window.addEventListener(event, markActivity, { capture: true, passive: true });
    }
    window.addEventListener("visibilitychange", () => {
      if (pageAway) return;
      if (document.visibilityState === "hidden") {
        if (ownLock()) refreshLock();
        saveSession();
        flush(true);
      } else {
        markActivity();
        if (ownLock()) refreshLock();
      }
    });
    window.addEventListener("pagehide", () => {
      pageAway = true;
      saveSession();
      flush(true);
      releaseLock();
    });
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) {
        pageAway = false;
        markActivity();
        if (ownLock()) refreshLock();
      }
    });
    setInterval(() => {
      if (pageAway) return;
      if (state && ownLock()) refreshLock();
      prepareBatch();
    }, 2000);
    setInterval(() => flush(false), 10_000);
    setInterval(() => refreshConfig().catch(() => {}), 60_000);
  }

  async function refreshConfig() {
    const res = await nativeFetch(base + "/v1/config?k=" + encodeURIComponent(key), {
      credentials: "omit", cache: "no-cache",
    });
    if (!res.ok) return;
    const next = await res.json();
    const restart = config && next.mask_inputs !== config.mask_inputs && recording();
    if (restart) {
      flush(false);
      stopRecording?.();
      stopRecording = undefined;
    }
    config = next;
    if (restart) activate();
  }

  function read(storage, name) {
    try {
      return JSON.parse(window[storage].getItem(name));
    } catch {
      return null;
    }
  }

  function write(storage, name, value) {
    try {
      window[storage].setItem(name, JSON.stringify(value));
    } catch {
      // Disabled storage still permits an in-memory session.
    }
  }

  function remove(storage, name) {
    try {
      window[storage].removeItem(name);
    } catch {
      // Storage may be disabled by the website's browser settings.
    }
  }

  function randomID() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
  }

  function emptyBatch() {
    return { events: [], logs: [], network: [], pages: [], dirty: false };
  }

  function text(value, length) {
    if (typeof value === "string") return value.slice(0, length);
    if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
      return String(value).slice(0, length);
    }
    return "";
  }

  function shortUser(identity) {
    return {
      id: text(identity?.id, 512),
      name: text(identity?.name, 512),
      email: text(identity?.email, 512),
    };
  }

  function fresh(now) {
    return {
      id: randomID(), key, started: now, last: now, next: 0,
      user, sample: Math.random() * 100 < config.sample_rate,
    };
  }

  function readLock(id) {
    return read("localStorage", "wr_lock:" + id);
  }

  // A tab whose timers were throttled can lose its session to another tab. Once lost, it stays lost:
  // the next activity starts a new session.
  function ownLock() {
    if (state.lost) return false;
    const lock = readLock(state.id);
    // A released lock only means loss when another tab has moved the session on.
    if (lock ? lock.owner !== owner : read("localStorage", "wr_s:" + state.id)?.next > state.next) state.lost = true;
    return !state.lost;
  }

  // Batch numbers are reserved in storage, so a tab that lost its session never reuses one.
  function syncNext(session) {
    const saved = read("localStorage", "wr_s:" + session.id);
    if (Number.isSafeInteger(saved?.next) && saved.next > session.next) session.next = saved.next;
    return saved;
  }

  function refreshLock() {
    write("localStorage", "wr_lock:" + state.id, { owner, at: Date.now(), hidden: document.visibilityState === "hidden" });
  }

  function releaseLock() {
    if (state && readLock(state.id)?.owner === owner) remove("localStorage", "wr_lock:" + state.id);
  }

  function saveSession() {
    if (!state || !ownLock()) return;
    syncNext(state);
    write("localStorage", "wr_s:" + state.id, state);
    lastSaved = Date.now();
  }

  function claimSession() {
    function claim() {
      const now = Date.now();
      const inTab = read("sessionStorage", tabKey);
      const recent = read("localStorage", "wr_last");
      const candidate = typeof inTab === "string" ? inTab : recent;
      if (typeof candidate === "string" && /^[a-f0-9]{32}$/.test(candidate)) {
        const previous = read("localStorage", "wr_s:" + candidate);
        const lock = readLock(candidate);
        if (previous?.key === key && Number.isSafeInteger(previous.next) &&
            now - previous.last < config.idle_minutes * 60_000 &&
            (!lock || lock.owner === owner || now - lock.at > (lock.hidden ? 120_000 : 6000))) {
          state = previous;
          state.last = now;
          if (!window.webrerunUser && !Object.values(user).some(Boolean)) user = shortUser(previous.user);
          state.user = user;
        }
      }
      if (!state) state = fresh(now);
      activate();
      pruneSessions();
    }

    if (navigator.locks) {
      return navigator.locks.request("wr_claim:" + key, claim);
    }
    claim();
  }

  function pruneSessions() {
    try {
      const cutoff = Date.now() - Math.max(config.idle_minutes * 60_000, 24 * 60 * 60_000);
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const name = localStorage.key(i);
        if (!name?.startsWith("wr_s:")) continue;
        const previous = read("localStorage", name);
        if (previous?.last < cutoff) {
          remove("localStorage", name);
          remove("localStorage", "wr_lock:" + previous.id);
        }
      }
    } catch {
      // Storage can be unavailable in embedded and private browsing contexts.
    }
  }

  function activate() {
    refreshLock();
    write("localStorage", "wr_last", state.id);
    write("sessionStorage", tabKey, state.id);
    saveSession();
    if (!state.sample) return;
    page();
    stopRecording = record({
      emit(event) {
        if (state.sample && ownLock() && active()) captured.events.push(redactReplay(event));
      },
      sampling: { mousemove: 50, scroll: 150 },
      checkoutEveryNms: 10 * 60_000,
      recordCanvas: false,
      collectFonts: false,
      maskAllInputs: config.mask_inputs,
      blockClass: "wr-block",
      maskTextClass: "wr-mask",
    });
  }

  function active() {
    return !!state && Date.now() - state.last < config.idle_minutes * 60_000;
  }

  function recording() {
    return state?.sample && active() && ownLock();
  }

  function markActivity() {
    if (!state) return;
    const now = Date.now();
    if (!active() || !ownLock()) {
      // Queue the old batch before changing the session the rrweb callback sees.
      flush(false);
      stopRecording?.();
      stopRecording = undefined;
      releaseLock();
      state = fresh(now);
      activate();
      return;
    }
    state.last = now;
    if (now - lastSaved >= 2000) {
      refreshLock();
      saveSession();
    }
  }

  function safeURL(value) {
    try {
      const url = new URL(value, location.href);
      if (url.protocol !== "http:" && url.protocol !== "https:") return url.protocol;
      url.username = "";
      url.password = "";
      for (const name of [...url.searchParams.keys()]) {
        if (secretName.test(name)) url.searchParams.set(name, "REDACTED");
      }
      if (url.hash.includes("=") && secretName.test(url.hash)) {
        url.hash = "REDACTED";
      }
      return url.href.slice(0, 4096);
    } catch {
      return "";
    }
  }

  function redactReplay(event) {
    if (event.type === 4 && typeof event.data?.href === "string") {
      event.data.href = safeURL(event.data.href);
    }
    // rrweb also embeds URLs in snapshot attributes, DOM mutations and CSS.
    const objects = [event.data];
    const parameter = /([?&])([^?&#=\s"'<>(),]+)=([^&#\s"'<>(),]*)/g;
    while (objects.length) {
      const object = objects.pop();
      if (!object || typeof object !== "object") continue;
      for (const field of Object.keys(object)) {
        const value = object[field];
        if (value && typeof value === "object") {
          objects.push(value);
        } else if (typeof value === "string" && value.includes("=")) {
          object[field] = value.replace(parameter, (original, separator, name) => {
            let decoded = name;
            try { decoded = decodeURIComponent(name); } catch { /* Keep the literal parameter name. */ }
            return secretName.test(decoded) ? separator + name + "=REDACTED" : original;
          });
        }
      }
    }
    return event;
  }

  function page() {
    if (!recording()) return;
    captured.pages.push({ ts: Date.now(), url: safeURL(location.href), title: text(document.title, 1000) });
  }

  function patchHistory() {
    for (const name of ["pushState", "replaceState"]) {
      const original = history[name];
      history[name] = function (...args) {
        const result = original.apply(this, args);
        page();
        return result;
      };
    }
    window.addEventListener("popstate", page);
    window.addEventListener("hashchange", page);
  }

  function describe(value, depth = 0) {
    if (value instanceof Error) return text(value.stack || value.message, 2000);
    if (value === null || value === undefined) return String(value);
    if (typeof value === "symbol" || typeof value === "function") return typeof value;
    if (typeof value !== "object") return text(value, 2000);
    if (depth === 2) return Array.isArray(value) ? "[…]" : "{…}";
    try {
      const entries = Object.keys(value).slice(0, 12).map((key) => {
        const d = Object.getOwnPropertyDescriptor(value, key);
        const child = d && "value" in d ? describe(d.value, depth + 1) : "[getter]";
        return text(key, 100) + ": " + child;
      });
      return ("{" + entries.join(", ") + "}").slice(0, 2000);
    } catch {
      return "[unavailable]";
    }
  }

  function log(level, args) {
    if (!recording() || captured.logs.length >= 2000) return;
    const message = args.slice(0, 12).map((arg) => describe(arg)).join(" ").slice(0, 2000);
    captured.logs.push({ ts: Date.now(), level, message });
  }

  function patchConsole() {
    for (const level of ["log", "info", "warn", "error", "debug"]) {
      const original = console[level];
      if (typeof original !== "function") continue;
      console[level] = function (...args) {
        try { log(level, args); } catch { /* Preserve the host call. */ }
        return original.apply(this, args);
      };
    }
    window.addEventListener("error", (event) => log("error", [event.error || event.message || "Resource load error"]));
    window.addEventListener("unhandledrejection", (event) => log("error", [event.reason]));
  }

  function isText(contentType) {
    return /^(text\/|application\/(?:[\w.+-]*\+)?(?:json|xml|x-www-form-urlencoded)\b)/i.test(contentType || "");
  }

  function bodyText(body, contentType) {
    if (!config.network_bodies) return "";
    if (typeof body === "string" && (!contentType || isText(contentType))) return body.slice(0, bodyLimit);
    if (body instanceof URLSearchParams) return body.toString().slice(0, bodyLimit);
    return "";
  }

  function requestItem(method, url) {
    if (!recording() || captured.network.length >= 2000) return null;
    return { sid: state.id, ts: Date.now(), method: text(method, 32), url: safeURL(url), status: 0,
      duration: 0, size: 0, error: "", request_body: "", response_body: "" };
  }

  function addRequest(item) {
    if (!item || state?.id !== item.sid || !ownLock() || captured.network.length >= 2000) return;
    const { sid, ...request } = item;
    captured.network.push(request);
  }

  function isRecorderURL(value) {
    try {
      const u = new URL(value, location.href);
      return u.origin === base && (u.pathname === "/v1/ingest" || u.pathname === "/v1/config" || u.pathname === "/r.js");
    } catch {
      return false;
    }
  }

  function size(value) {
    const n = Number(value);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  }

  async function readText(body) {
    if (!body) return "";
    const reader = body.getReader();
    const text = new TextDecoder();
    let data = "", bytes = 0;
    try {
      while (bytes < bodyLimit) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = value.subarray(0, bodyLimit - bytes);
        bytes += chunk.length;
        data += text.decode(chunk, { stream: true });
      }
      return (data + text.decode()).slice(0, bodyLimit);
    } finally {
      // A cloned fetch response can still be streaming on the host's branch.
      reader.cancel().catch(() => {});
    }
  }

  function patchFetch() {
    const original = window.fetch;
    window.fetch = function (input, init) {
      const request = input instanceof Request ? input : null;
      let requestCopy;
      if (request && config.network_bodies && recording() && !init?.body && !isRecorderURL(request.url)) {
        try {
          if (isText(new Headers(init?.headers || request.headers).get("content-type"))) requestCopy = request.clone();
        } catch { /* The original Request might already have been consumed. */ }
      }
      const promise = original.apply(this, arguments);
      try {
        const url = request ? request.url : String(input);
        if (isRecorderURL(url)) return promise;
        const item = requestItem(init?.method || request?.method || "GET", url);
        if (!item) return promise;
        if (config.network_bodies) {
          const type = new Headers(init?.headers || request?.headers).get("content-type");
          item.request_body = bodyText(init?.body, type);
        }
        const requestBody = requestCopy ? readText(requestCopy.body).catch(() => "") : null;
        promise.then(async (res) => {
          item.status = res.status;
          item.size = size(res.headers.get("content-length"));
          item.duration = Math.max(0, Date.now() - item.ts);
          if (config.network_bodies && isText(res.headers.get("content-type"))) {
            try { item.response_body = await readText(res.clone().body); } catch { /* Opaque response. */ }
          }
          if (requestBody) item.request_body = await requestBody;
          addRequest(item);
        }, async (err) => {
          item.duration = Math.max(0, Date.now() - item.ts);
          item.error = text(err?.message, 2000) || "Fetch failed";
          if (requestBody) item.request_body = await requestBody;
          addRequest(item);
        }).catch(() => {});
      } catch { /* Preserve the original fetch promise. */ }
      return promise;
    };
  }

  function patchXHR() {
    const proto = XMLHttpRequest.prototype;
    const open = proto.open;
    const send = proto.send;
    const requests = new WeakMap();
    proto.open = function (method, url) {
      const result = open.apply(this, arguments);
      requests.set(this, { method, url: String(url) });
      return result;
    };
    proto.send = function (body) {
      const request = requests.get(this);
      const item = request && !isRecorderURL(request.url) && requestItem(request.method, request.url);
      if (!item) return send.apply(this, arguments);
      item.request_body = bodyText(body);
      const finish = () => {
        try {
          item.status = this.status;
          item.duration = Math.max(0, Date.now() - item.ts);
          item.size = size(this.getResponseHeader("content-length"));
          if (!item.status) item.error = "XHR failed or was aborted";
          if (config.network_bodies && isText(this.getResponseHeader("content-type")) &&
              (!this.responseType || this.responseType === "text")) {
            item.response_body = this.responseText.slice(0, bodyLimit);
          }
        } catch { /* The request can be aborted or its response opaque. */ }
        addRequest(item);
      };
      this.addEventListener("loadend", finish, { once: true });
      try {
        return send.apply(this, arguments);
      } catch (error) {
        this.removeEventListener("loadend", finish);
        finish();
        throw error;
      }
    };
  }

  async function gzip(data) {
    const stream = data.stream().pipeThrough(new CompressionStream("gzip"));
    return new Response(stream).blob();
  }

  async function encode(meta, events, session, sequence) {
    const baseMeta = { ...meta, logs: [], network: [], pages: [] };
    const records = [
      ...events.map((value) => ["events", value]),
      ...meta.logs.map((value) => ["logs", value]),
      ...meta.network.map((value) => ["network", value]),
      ...meta.pages.map((value) => ["pages", value]),
    ];
    async function pack(from, to) {
      const m = { ...baseMeta, logs: [], network: [], pages: [] };
      const items = [];
      for (let i = from; i < to; i++) {
        const [group, value] = records[i];
        if (group === "events") items.push(value);
        else m[group].push(value);
      }
      const raw = [new Blob([JSON.stringify(m)]), new Blob([JSON.stringify(items)])];
      if (raw[0].size <= maxMetaBytes && raw[1].size <= maxEventBytes) {
        const parts = await Promise.all(raw.map(gzip));
        if (parts[0].size + parts[1].size <= maxBatchBytes) {
          const q = new URLSearchParams({ k: key, s: session.id, n: sequence++,
            m: parts[0].size, t: session.started });
          if (queue.length >= 20) queue.shift();
          queue.push({ url: base + "/v1/ingest?" + q, body: new Blob(parts, { type: "text/plain" }) });
          return;
        }
      }
      if (to - from > 1) {
        const mid = from + Math.floor((to - from) / 2);
        await pack(from, mid);
        await pack(mid, to);
      }
    }
    await pack(0, records.length);
  }

  let encoding = Promise.resolve();
  function prepareBatch() {
    if (state?.sample && (captured.events.length || captured.logs.length || captured.network.length ||
        captured.pages.length || captured.dirty)) {
      const batch = captured;
      const session = state;
      const meta = {
        url: safeURL(location.href), title: text(document.title, 1000),
        width: screen.width, height: screen.height, user: session.user,
        logs: batch.logs, network: batch.network, pages: batch.pages,
      };
      captured = emptyBatch();
      const lost = !ownLock();
      const saved = syncNext(session);
      const sequence = session.next;
      // Reserve sequence numbers before compression so a reload or another tab cannot reuse them.
      session.next += Math.max(1, batch.events.length + meta.logs.length + meta.network.length + meta.pages.length);
      if (!lost) saveSession();
      else if (saved) write("localStorage", "wr_s:" + session.id, { ...saved, next: session.next });
      encoding = encoding.then(async () => {
        await encode(meta, batch.events, session, sequence);
      }).catch(() => {});
    }
  }

  function flush(hidden) {
    if (hidden) beaconQueue();
    prepareBatch();
    encoding.then(() => deliver(hidden));
  }

  // Beacons go in order and stop at the first that cannot go, because the writer skips a batch
  // number below one it already stored. The batch in flight is sent again: its plain fetch dies with
  // the page, and ingest drops a repeated batch number.
  function beaconQueue() {
    while (queue.length && queue[0].body.size < 60_000 && nativeBeacon?.(queue[0].url, queue[0].body)) queue.shift();
  }

  async function deliver(hidden) {
    if (hidden) beaconQueue();
    if (sending) return;
    sending = true;
    try {
      while (queue.length) {
        const next = queue[0];
        try {
          const res = await nativeFetch(next.url, {
            method: "POST", body: next.body, credentials: "omit",
            keepalive: hidden && next.body.size < 60_000,
          });
          if (res.status === 429 || res.status >= 500) break;
          if (queue[0] === next) queue.shift();
        } catch {
          break;
        }
      }
    } finally {
      sending = false;
    }
  }
})();

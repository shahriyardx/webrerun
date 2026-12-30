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
  const eventName = /^[A-Za-z0-9_.:-]{1,64}$/;
  const activityEvents = ["pointerdown", "keydown", "input", "scroll", "touchstart"];
  const clickWindow = 1000;
  const rollingWindow = 60_000;
  const sessionHeader = "X-WebRerun-Session-ID";
  const maskedTarget = ".wr-block, .wr-mask";
  const fieldTarget = "input, textarea, select, [contenteditable]:not([contenteditable=false])";
  const clickControl = "a[href], button, summary, label, [role=button], [role=link], [role=tab], [role=checkbox], [role=switch]";
  let user = shortUser(window.webrerunUser);
  let consent = window.webrerunConsent === true;
  let captureGeneration = 0, lastSnapshot = 0;
  let delivery = typeof AbortController === "function" ? new AbortController() : undefined;
  let state, config, stopRecording, lastSaved = 0;
  let captured = emptyBatch();
  let earlyEvents = [];
  let clickBurst, deadClick;
  let currentView, initialView, lastPageTs = 0, vitalsStarted = false;
  const pageViews = [];
  let queue = [];
  let sending = false;
  let pageAway = false;

  window.webrerun = {
    identify(identity) {
      user = shortUser(identity);
      if (!updateEligibility() || !state) return;
      state.user = user;
      saveSession();
      if (state.sample) captured.dirty = true;
    },
    consent(granted) {
      consent = granted === true;
      updateEligibility();
    },
    track(name, properties) {
      if (typeof name !== "string" || !eventName.test(name)) return;
      const events = state ? (recording() ? captured.signals : undefined) : config ? undefined : earlyEvents;
      if (!events || events.length >= 2000) return;
      const signal = { kind: "custom_event", ts: Date.now(), name };
      const safe = eventProperties(properties);
      if (safe) signal.properties = safe;
      events.push(signal);
    },
  };

  start().catch(() => { /* Recording must not interfere with the host page. */ }).finally(() => { earlyEvents = undefined; });

  async function start() {
    await refreshConfig();
    if (!config) return;
    if (eligible()) await claimSession();
    patchHistory();
    patchConsole();
    patchFetch();
    patchXHR();

    for (const event of activityEvents) {
      window.addEventListener(event, markActivity, { capture: true, passive: true });
    }
    window.addEventListener("click", captureClick, { capture: true, passive: true });
    window.addEventListener("visibilitychange", () => {
      if (pageAway) return;
      if (document.visibilityState === "hidden") {
        resetClicks();
        if (state && ownLock()) refreshLock();
        saveSession();
        flush(true);
      } else {
        markActivity();
        if (state && ownLock()) refreshLock();
      }
    });
    window.addEventListener("pagehide", () => {
      pageAway = true;
      resetClicks();
      saveSession();
      flush(true);
      releaseLock();
    });
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) {
        pageAway = false;
        markActivity();
        page("back-forward-cache", event.timeStamp);
        if (state && ownLock()) refreshLock();
      }
    });
    setInterval(() => {
      if (pageAway) return;
      if (state && ownLock()) refreshLock();
      if (errorOnly() && recording() && Date.now() - lastSnapshot >= 12_000) record.takeFullSnapshot?.();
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
    const previous = config;
    config = next;
    if (!previous) return;
    const changesSnapshot = previous.mask_inputs !== next.mask_inputs || previous.recording_mode !== next.recording_mode;
    if (changesSnapshot && state) pauseCapture();
    updateEligibility();
  }

  function errorOnly() {
    return config?.recording_mode === "on_error";
  }

  function eligible() {
    if (!config || (config.require_consent && !consent) ||
        (config.require_identity && !user.id.trim() && !user.email.trim())) return false;
    const path = location.pathname || new URL(location.href).pathname;
    return !config.path_prefixes?.length || config.path_prefixes.some((prefix) =>
      prefix === "/" || path === prefix || path.startsWith(prefix + "/"));
  }

  function pauseCapture() {
    if (!state) return;
    captureGeneration++;
    delivery?.abort();
    if (delivery) delivery = new AbortController();
    queue.length = 0;
    stopRecording?.();
    stopRecording = undefined;
    resetClicks();
    releaseLock();
    remove("sessionStorage", tabKey);
    if (read("localStorage", "wr_last") === state.id) remove("localStorage", "wr_last");
    remove("localStorage", "wr_s:" + state.id);
    state = undefined;
    currentView = undefined;
    initialView = undefined;
    pageViews.length = 0;
    captured = emptyBatch();
  }

  function updateEligibility() {
    if (!eligible()) {
      pauseCapture();
      return false;
    }
    if (!state) void claimSession();
    return true;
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
    return { events: [], logs: [], network: [], pages: [], signals: [], vitals: new Map(), dirty: false };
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

  function eventProperties(properties) {
    if (!properties || typeof properties !== "object" || Array.isArray(properties)) return;
    try {
      const safe = Object.create(null);
      let remainingBytes = 4094;
      for (const key of Object.keys(properties).slice(0, 32)) {
        if (!key || key.length > 100 || secretName.test(key)) continue;
        let value = Object.getOwnPropertyDescriptor(properties, key)?.value;
        if (typeof value === "string") value = value.slice(0, 512);
        else if (value !== null && typeof value !== "boolean" && !Number.isFinite(value)) continue;
        const bytes = new Blob([JSON.stringify(key), ":", JSON.stringify(value)]).size + 1;
        if (bytes > remainingBytes) continue;
        remainingBytes -= bytes;
        safe[key] = value;
      }
      if (remainingBytes < 4094) return safe;
    } catch { /* Proxies can throw while their properties are inspected. */ }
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
      if (state || !eligible()) return;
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
      activate("initial");
      if (state.sample && earlyEvents && !config.require_identity && !config.require_consent && !config.path_prefixes?.length) {
        captured.signals.push(...earlyEvents);
      }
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

  function activate(viewType) {
    refreshLock();
    write("localStorage", "wr_last", state.id);
    write("sessionStorage", tabKey, state.id);
    saveSession();
    if (!state.sample) return;
    page(viewType);
    watchVitals();
    stopRecording = record({
      emit(event) {
        if (recording()) {
          if (event.type === 2) lastSnapshot = Date.now();
          captured.events.push(redactReplay(event));
          if (errorOnly() && captured.events.length >= 8000) trimRolling(4000);
        }
      },
      sampling: { mousemove: 50, scroll: 150 },
      checkoutEveryNms: errorOnly() ? 12_000 : 10 * 60_000,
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
    return eligible() && state?.sample && active() && ownLock();
  }

  function markActivity() {
    if (!updateEligibility() || !state) return;
    const now = Date.now();
    if (!active() || !ownLock()) {
      // Queue the old batch before changing the session the rrweb callback sees.
      flush(false);
      if (errorOnly()) captured = emptyBatch();
      stopRecording?.();
      stopRecording = undefined;
      releaseLock();
      resetClicks();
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

  function page(type = "history", start = window.performance?.now() ?? 0) {
    if (!recording()) return;
    const href = location.href;
    if (type === "history" && currentView?.session === state.id && currentView.href === href) return;
    resetClicks();
    const ts = lastPageTs = Math.max(Date.now(), lastPageTs + 1);
    const url = safeURL(href);
    captured.pages.push({ ts, url, title: text(document.title, 1000) });
    currentView = { ts, url, href, session: state.id, type, start };
    if (type === "initial") initialView = currentView;
    // Soft navigation notifications can arrive after the browser has already changed routes again.
    pageViews.push(currentView);
    if (pageViews.length > 100) pageViews.shift();
  }

  function patchHistory() {
    for (const name of ["pushState", "replaceState"]) {
      const original = history[name];
      history[name] = function (...args) {
        const result = original.apply(this, args);
        if (updateEligibility()) page();
        return result;
      };
    }
    const visit = () => { if (updateEligibility()) page(); };
    window.addEventListener("popstate", visit);
    window.addEventListener("hashchange", visit);
    window.navigation?.addEventListener("currententrychange", visit);
  }

  function watchVitals() {
    if (vitalsStarted || typeof webVitals === "undefined") return;
    vitalsStarted = true;
    const options = { reportAllChanges: true, reportSoftNavs: true };
    for (const observe of [webVitals.onLCP, webVitals.onCLS, webVitals.onINP]) {
      try { observe(reportVital, options); } catch { /* A browser may expose only some timing APIs. */ }
    }
  }

  function reportVital(metric) {
    if (!state?.sample || !ownLock() || !Number.isFinite(metric.value) || metric.value < 0) return;
    const href = metric.navigationURL;
    const start = metric.navigationStartTime;
    let view;
    if (metric.navigationType === "soft-navigation") {
      view = pageViews.find((item) => item.type === "history" && item.href === href && item.start >= start);
    } else if (metric.navigationType === "back-forward-cache") {
      view = pageViews.find((item) => item.type === "back-forward-cache" && item.start === start);
    } else if (initialView && (!href || initialView.href.split("#")[0] === href.split("#")[0])) {
      view = initialView;
    }
    if (view?.session !== state.id) return;
    const kind = metric.name.toLowerCase();
    captured.vitals.set(kind + ":" + view.ts, { kind, ts: Date.now(), value: metric.value, page_ts: view.ts, url: view.url });
    if (pageAway || document.visibilityState === "hidden") queueMicrotask(() => flush(true));
  }

  function cancelDeadClick() {
    if (!deadClick) return;
    clearTimeout(deadClick.timer);
    deadClick.observer.disconnect();
    deadClick = undefined;
  }

  function resetClicks() {
    clickBurst = undefined;
    cancelDeadClick();
  }

  function escapeCSS(value) {
    return window.CSS?.escape ? window.CSS.escape(value) : value.replace(/[^\w-]/g, "\\$&");
  }

  /** Up to three levels from the element up, such as "form#buy > div.row > button.primary". */
  function selectorOf(element) {
    const parts = [];
    for (let node = element; node?.nodeType === 1 && parts.length < 3; node = node.parentElement) {
      const tag = node.tagName.toLowerCase();
      if (node.id) {
        parts.unshift(tag + "#" + escapeCSS(node.id));
        break;
      }
      parts.unshift(tag + [...node.classList].slice(0, 2).map((name) => "." + escapeCSS(name)).join(""));
    }
    return parts.join(" > ").slice(0, 200);
  }

  function visibleText(element) {
    // Large containers (a click on empty page space) have no useful label, and reading them forces layout.
    const own = (element.textContent || "").length <= 1000 ? element.innerText || "" : "";
    const label = own.replace(/\s+/g, " ").trim() || element.getAttribute("aria-label") || element.getAttribute("title") || "";
    return text(label.replace(/\s+/g, " ").trim(), 100);
  }

  /** What a click hit. Text is left out on form fields, editable areas and elements that hold masked parts. */
  function clickDetails(event, element, field) {
    const page = document.documentElement;
    const at = (offset, size) => Math.min(1, Math.max(0, Math.round(offset / Math.max(1, size) * 10_000) / 10_000));
    return {
      url: currentView?.url || safeURL(location.href),
      x: at(event.clientX + (window.scrollX || 0), page.scrollWidth),
      y: at(event.clientY + (window.scrollY || 0), page.scrollHeight),
      name: field || element.querySelector(maskedTarget) ? "" : visibleText(element),
      selector: selectorOf(element),
      tag: element.tagName.toLowerCase(),
    };
  }

  function captureClick(event) {
    if (!event.isTrusted || event.button !== 0 || event.detail === 0 || !recording()) return;
    const elements = event.composedPath().filter((node) => node.nodeType === 1);
    const target = elements[0];
    // Nothing at all is kept for clicks in masked or blocked parts, not even the position.
    if (!target || elements.some((node) => node.matches(maskedTarget))) {
      resetClicks();
      return;
    }
    const control = elements.find((node) => node.matches(clickControl));
    const ts = Date.now();
    const field = elements.some((node) => node.isContentEditable || node.matches(fieldTarget));
    const details = clickDetails(event, control || target, field);
    if (captured.signals.length < 2000) captured.signals.push({ kind: "click", ts, ...details });
    if (field) {
      resetClicks();
      return;
    }
    const { clientX: x, clientY: y } = event;
    const sameSpot = clickBurst && (!control || !clickBurst.control || control === clickBurst.control) &&
      Math.hypot(clickBurst.x - x, clickBurst.y - y) <= 25;
    const repeats = clickBurst && (sameSpot || (control && control === clickBurst.control));
    cancelDeadClick();
    if (repeats && clickBurst.reported && ts - clickBurst.last <= clickWindow) {
      clickBurst.last = ts;
      return;
    }
    if (!repeats || ts - clickBurst.ts > clickWindow) clickBurst = { ts, x, y, control, count: 0 };
    clickBurst.last = ts;
    if (++clickBurst.count >= 3) {
      clickBurst.reported = true;
      captured.signals.push({ kind: "rage_click", ts, ...details });
      return;
    }

    // Wait for native activation and application handlers. Any visible response or request cancels the candidate.
    if (!control || !window.MutationObserver || !document.body || elements.some((node) =>
      node.matches("[aria-busy=true], :disabled, [aria-disabled=true], label, a[download], a[target]:not([target=_self]), audio, video"))) return;
    const view = currentView;
    const observer = new window.MutationObserver(cancelDeadClick);
    observer.observe(document.body, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ["aria-busy", "aria-checked", "aria-expanded", "aria-hidden", "aria-pressed", "aria-selected",
        "class", "data-state", "disabled", "hidden", "open", "style"],
    });
    const timer = setTimeout(() => {
      cancelDeadClick();
      if (currentView === view && view.href === location.href && target.isConnected && recording()) {
        captured.signals.push({ kind: "dead_click", ts, ...details });
      }
    }, clickWindow);
    deadClick = { observer, timer };
  }

  // "Name: message", then the frames. Chrome's stack already starts with that line (with the name the
  // error had when it was created); Firefox and Safari stacks hold only the frames.
  function describeError(error) {
    const name = text(error.name, 200) || "Error";
    const message = text(error.message, 2000);
    const title = message ? name + ": " + message : name;
    const stack = text(error.stack, 20000).trim();
    if (stack.startsWith(title)) return stack.slice(0, 2000);
    const chromeFrames = stack.search(/^\s+at /m);
    let frames = stack;
    if (chromeFrames >= 0) frames = stack.slice(chromeFrames).replace(/^\n+/, "");
    else if (message && stack.endsWith(message)) frames = ""; // Chrome, no frames.
    return (frames ? title + "\n" + frames : title).slice(0, 2000);
  }

  function describe(value, depth = 0) {
    if (value instanceof Error) return describeError(value);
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
    if (level === "error") triggerCapture();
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
    if (!recording()) return null;
    cancelDeadClick();
    if (captured.network.length >= 2000) return null;
    return { sid: state.id, ts: Date.now(), method: text(method, 32), url: safeURL(url), status: 0,
      duration: 0, size: 0, error: "", request_body: "", response_body: "" };
  }

  function addRequest(item) {
    if (!item || state?.id !== item.sid || !ownLock() || captured.network.length >= 2000) return;
    const { sid, ...request } = item;
    captured.network.push(request);
    if (request.status === 0 || request.status >= 400) triggerCapture();
  }

  function headerAllowed(value) {
    if (!config.backend_session_header || !recording() || isRecorderURL(value)) return false;
    try {
      const url = new URL(value, location.href);
      return (url.protocol === "https:" || url.protocol === "http:") &&
        url.origin === new URL(location.href).origin;
    } catch { return false; }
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
      try {
        if ((init?.mode ?? request?.mode) !== "no-cors" && headerAllowed(request ? request.url : String(input))) {
          const headers = new Headers(init?.headers ?? request?.headers);
          if (!headers.has(sessionHeader)) headers.set(sessionHeader, state.id);
          init = { ...init, headers };
        }
      } catch { /* Preserve caller options if the request cannot be inspected. */ }
      let requestCopy;
      if (request && config.network_bodies && recording() && !init?.body && !isRecorderURL(request.url)) {
        try {
          if (isText(new Headers(init?.headers || request.headers).get("content-type"))) requestCopy = request.clone();
        } catch { /* The original Request might already have been consumed. */ }
      }
      const promise = original.call(this, input, init);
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
    const setHeader = proto.setRequestHeader;
    const requests = new WeakMap();
    proto.open = function (method, url) {
      const result = open.apply(this, arguments);
      requests.set(this, { method, url: String(url) });
      return result;
    };
    proto.setRequestHeader = function (name, value) {
      const result = setHeader.apply(this, arguments);
      const request = requests.get(this);
      if (request && String(name).toLowerCase() === sessionHeader.toLowerCase()) request.hasSessionHeader = true;
      return result;
    };
    proto.send = function (body) {
      const request = requests.get(this);
      if (request && !request.hasSessionHeader && headerAllowed(request.url)) {
        try { setHeader.call(this, sessionHeader, state.id); } catch { /* Preserve the host request. */ }
      }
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

  async function encode(meta, events, session, sequence, generation) {
    const { logs, network, pages, signals, ...baseMeta } = meta;
    const records = [
      ...events.map((value) => ["events", value]),
      ...logs.map((value) => ["logs", value]),
      ...network.map((value) => ["network", value]),
      ...pages.map((value) => ["pages", value]),
      ...signals.map((value) => ["signals", value]),
    ];
    async function pack(from, to) {
      const m = { ...baseMeta, logs: [], network: [], pages: [] };
      const items = [];
      for (let i = from; i < to; i++) {
        const [group, value] = records[i];
        if (group === "events") items.push(value);
        else if (group === "signals") (m.signals ??= []).push(value);
        else m[group].push(value);
      }
      const raw = [new Blob([JSON.stringify(m)]), new Blob([JSON.stringify(items)])];
      if (raw[0].size <= maxMetaBytes && raw[1].size <= maxEventBytes) {
        const parts = await Promise.all(raw.map(gzip));
        if (generation !== captureGeneration) return;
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
  function trimRolling(maxEvents = 8000) {
    const cutoff = Date.now() - rollingWindow;
    const events = captured.events;
    const earliest = Math.max(0, events.length - maxEvents);
    const snapshot = events.findIndex((event, index) => index >= earliest && event.type === 2 && event.timestamp >= cutoff);
    if (snapshot >= 0) {
      let prefix = snapshot;
      if (events[prefix - 1]?.type === 4) prefix--;
      events.splice(0, prefix);
    } else if (events.length > maxEvents || (events.length && events[0].timestamp < cutoff)) {
      events.length = 0;
      record.takeFullSnapshot?.();
    }
    for (const group of ["logs", "network", "pages", "signals"]) {
      captured[group] = captured[group].filter((item) => item.ts >= cutoff);
    }
    for (const [key, vital] of captured.vitals) if (vital.ts < cutoff) captured.vitals.delete(key);
  }

  function triggerCapture() {
    if (!errorOnly() || !recording()) return;
    trimRolling();
    if (!captured.events.some((event) => event.type === 2)) record.takeFullSnapshot?.();
    prepareBatch(true);
    record.takeFullSnapshot?.();
    encoding.then(() => deliver(false));
  }

  function prepareBatch(triggered = false) {
    if (errorOnly() && !triggered) {
      trimRolling();
      return;
    }
    if (state?.sample && (captured.events.length || captured.logs.length || captured.network.length ||
        captured.pages.length || captured.signals.length || captured.vitals.size || captured.dirty)) {
      const batch = captured;
      const session = state;
      const meta = {
        url: currentView?.url || safeURL(location.href), title: text(document.title, 1000),
        consent, capture_trigger: triggered,
        width: screen.width, height: screen.height, user: session.user,
        logs: batch.logs, network: batch.network, pages: batch.pages,
        signals: [...batch.signals, ...batch.vitals.values()],
      };
      captured = emptyBatch();
      const lost = !ownLock();
      const saved = syncNext(session);
      const sequence = session.next;
      const generation = captureGeneration;
      // Reserve sequence numbers before compression so a reload or another tab cannot reuse them.
      session.next += Math.max(1, batch.events.length + meta.logs.length + meta.network.length + meta.pages.length + meta.signals.length);
      if (!lost) saveSession();
      else if (saved) write("localStorage", "wr_s:" + session.id, { ...saved, next: session.next });
      encoding = encoding.then(async () => {
        await encode(meta, batch.events, session, sequence, generation);
      }).catch(() => {});
    }
  }

  function flush(hidden) {
    if (!state || !eligible()) return;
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
    const signal = delivery?.signal;
    try {
      while (queue.length && !signal?.aborted) {
        const next = queue[0];
        try {
          const res = await nativeFetch(next.url, {
            method: "POST", body: next.body, credentials: "omit",
            signal,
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

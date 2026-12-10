# `webrerun` npm Package Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a ~1 KB `webrerun` npm package that loads the WebRerun recorder (`r.js`) from the user's server in any web framework, plus a `webrerun/react` component.

**Architecture:** `src/index.ts` injects `<script src="{host}/r.js" data-key="{key}">` and keeps a private queue of `identify` / `consent` / `track` calls until the recorder sets `window.webrerun`. `src/react.tsx` is a `"use client"` component that calls `init` and `identify` from effects. Built with plain `tsc` to ESM + `.d.ts`.

**Tech Stack:** TypeScript ~5.9, vitest ^4.1 (jsdom ^31 and node environments), React ^19.2 + @testing-library/react ^16.3 (dev only), pnpm.

**Spec:** `docs/superpowers/specs/2026-12-10-npm-package-design.md`

## Global Constraints

- Package name `webrerun`, folder `packages/webrerun/`, `"type": "module"`, zero runtime dependencies.
- `react` is an optional peer dependency (`peerDependenciesMeta.react.optional: true`).
- Build is `tsc` only. No bundler. `"sideEffects": false`.
- The loader must never define `window.webrerun` itself: `web/recorder/recorder.js` line 7 exits when `window.webrerun` already exists.
- On the server (`typeof window === "undefined"`) every export is a no-op and never touches `document`.
- Queue cap: 100 entries. Further calls are dropped.
- Do not change `web/recorder/recorder.js` or any Go code.
- The working tree has unrelated uncommitted changes in `ui/`, `deploy/`, and `docker-compose.yml`. Every commit uses an explicit pathspec (`git commit -- <paths>`). Never `git add -A` or `git commit -a`.
- License field: `AGPL-3.0-only`, matching the repository `LICENSE`.

## Review Focus

1. Host given with a trailing slash or path (`https://rec.example.com/`) → script `src` is still `https://rec.example.com/r.js`. Test in Task 1.
2. `r.js` blocked by an ad blocker or CSP (`error` event) → no throw, queue cleared, later calls do not grow without bound past 100. Test in Task 1.
3. Recorder loads but bails out (old browser without `CompressionStream`, so no `window.webrerun`) → `load` handler does not throw. Test in Task 1.
4. The plain `<script>` tag is also on the page → `init` adds no second tag and replays queued calls into the existing recorder. Test in Task 1.
5. React passes a new `user` object with the same values on every render → `identify` is not called again. Test in Task 2.

---

### Task 1: Core loader (`webrerun`)

**Files:**
- Create: `packages/webrerun/package.json`
- Create: `packages/webrerun/tsconfig.json`
- Create: `packages/webrerun/src/index.ts`
- Test: `packages/webrerun/src/index.test.ts`
- Test: `packages/webrerun/src/server.test.tsx` (node environment; the React part is added in Task 2)
- Modify: `.gitignore` (append two lines)

**Interfaces:**
- Consumes: nothing.
- Produces (from `src/index.ts`):
  - `type User = { id?: string; name?: string; email?: string }`
  - `type InitOptions = { key: string; host: string; user?: User; consent?: boolean; nonce?: string }`
  - `function init(options: InitOptions): void`
  - `function identify(user: User): void`
  - `function consent(granted: boolean): void`
  - `function track(name: string, properties?: Record<string, unknown>): void`

- [ ] **Step 1: Scaffold the package**

`packages/webrerun/package.json`:

```json
{
  "name": "webrerun",
  "version": "0.1.0",
  "description": "Load the WebRerun session recorder in React, Next.js, Vue, Svelte, and other web apps.",
  "license": "AGPL-3.0-only",
  "type": "module",
  "sideEffects": false,
  "files": ["dist"],
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    },
    "./react": {
      "types": "./dist/react.d.ts",
      "default": "./dist/react.js"
    }
  },
  "scripts": {
    "build": "tsc",
    "test": "vitest run",
    "prepack": "pnpm build"
  },
  "peerDependencies": {
    "react": ">=18"
  },
  "peerDependenciesMeta": {
    "react": {
      "optional": true
    }
  },
  "devDependencies": {
    "@testing-library/react": "^16.3.3",
    "@types/react": "^19.2.0",
    "jsdom": "^31.0.1",
    "react": "^19.2.0",
    "react-dom": "^19.2.0",
    "typescript": "~5.9.0",
    "vitest": "^4.1.0"
  }
}
```

`packages/webrerun/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "lib": ["ES2022", "DOM"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "jsx": "react-jsx",
    "strict": true,
    "declaration": true,
    "rootDir": "src",
    "outDir": "dist",
    "skipLibCheck": true
  },
  "include": ["src"],
  "exclude": ["src/**/*.test.ts", "src/**/*.test.tsx"]
}
```

Append to the repository root `.gitignore`:

```
packages/webrerun/node_modules/
packages/webrerun/dist/
```

Run: `cd packages/webrerun && pnpm install`
Expected: `pnpm-lock.yaml` created in `packages/webrerun/`, no errors.

- [ ] **Step 2: Write the failing tests**

`packages/webrerun/src/index.test.ts`:

```ts
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

type Api = typeof import("./index.js");
let api: Api;

const options = { key: "pk_1", host: "https://rec.example.com" };

beforeEach(async () => {
  vi.resetModules();
  document.head.innerHTML = "";
  delete window.webrerun;
  delete window.webrerunUser;
  delete window.webrerunConsent;
  api = await import("./index.js");
});

function scripts() {
  return document.head.querySelectorAll("script");
}

function fakeRecorder(log: string[] = []) {
  return {
    identify: vi.fn((user: unknown) => log.push("identify:" + JSON.stringify(user))),
    consent: vi.fn((granted: unknown) => log.push("consent:" + granted)),
    track: vi.fn((name: unknown) => log.push("track:" + name)),
  };
}

function load(recorder?: ReturnType<typeof fakeRecorder>) {
  if (recorder) window.webrerun = recorder;
  scripts()[0].dispatchEvent(new Event("load"));
}

describe("init", () => {
  it("adds one async script tag for the project", () => {
    api.init(options);
    const tags = scripts();
    expect(tags).toHaveLength(1);
    expect(tags[0].src).toBe("https://rec.example.com/r.js");
    expect(tags[0].dataset.key).toBe("pk_1");
    expect(tags[0].async).toBe(true);
    expect(tags[0].hasAttribute("nonce")).toBe(false);
  });

  it("ignores a trailing slash or path on the host", () => {
    api.init({ ...options, host: "https://rec.example.com/some/path/" });
    expect(scripts()[0].src).toBe("https://rec.example.com/r.js");
  });

  it("sets the CSP nonce when given", () => {
    api.init({ ...options, nonce: "abc123" });
    expect(scripts()[0].getAttribute("nonce")).toBe("abc123");
  });

  it("adds no second tag when called again", () => {
    api.init(options);
    api.init({ ...options, key: "pk_2" });
    expect(scripts()).toHaveLength(1);
    expect(scripts()[0].dataset.key).toBe("pk_1");
  });

  it("sets user and consent globals for the recorder", () => {
    api.init({ ...options, user: { id: "u1", email: "a@b.com" }, consent: true });
    expect(window.webrerunUser).toEqual({ id: "u1", email: "a@b.com" });
    expect(window.webrerunConsent).toBe(true);
  });

  it("leaves user and consent globals alone when not given", () => {
    window.webrerunUser = { id: "from-page" };
    api.init(options);
    expect(window.webrerunUser).toEqual({ id: "from-page" });
    expect(window.webrerunConsent).toBeUndefined();
  });

  it("never defines window.webrerun itself", () => {
    api.track("early");
    api.init(options);
    expect(window.webrerun).toBeUndefined();
  });

  it("throws on an invalid host and allows a retry", () => {
    expect(() => api.init({ ...options, host: "not a url" })).toThrow();
    expect(scripts()).toHaveLength(0);
    api.init(options);
    expect(scripts()).toHaveLength(1);
  });

  it("adds no tag when the recorder is already on the page and replays the queue", () => {
    api.track("early");
    const recorder = fakeRecorder();
    window.webrerun = recorder;
    api.init(options);
    expect(scripts()).toHaveLength(0);
    expect(recorder.track).toHaveBeenCalledWith("early");
  });
});

describe("queue", () => {
  it("replays calls made before load in call order", () => {
    const log: string[] = [];
    api.identify({ id: "u1" });
    api.init(options);
    api.track("signup", { plan: "pro" });
    api.consent(true);
    const recorder = fakeRecorder(log);
    load(recorder);
    expect(log).toEqual(['identify:{"id":"u1"}', "track:signup", "consent:true"]);
    expect(recorder.track).toHaveBeenCalledWith("signup", { plan: "pro" });
  });

  it("calls the recorder directly after load", () => {
    api.init(options);
    const recorder = fakeRecorder();
    load(recorder);
    api.identify({ id: "u2" });
    expect(recorder.identify).toHaveBeenCalledTimes(1);
    expect(recorder.identify).toHaveBeenCalledWith({ id: "u2" });
  });

  it("drops queued calls when the script fails to load", () => {
    api.track("lost");
    api.init(options);
    scripts()[0].dispatchEvent(new Event("error"));
    const recorder = fakeRecorder();
    window.webrerun = recorder;
    api.track("kept");
    expect(recorder.track).toHaveBeenCalledTimes(1);
    expect(recorder.track).toHaveBeenCalledWith("kept");
  });

  it("does not throw when the recorder loads but does not start", () => {
    api.track("early");
    api.init(options);
    expect(() => load()).not.toThrow();
    const recorder = fakeRecorder();
    window.webrerun = recorder;
    api.track("later");
    expect(recorder.track).toHaveBeenCalledTimes(1);
  });

  it("keeps at most 100 queued calls", () => {
    for (let i = 0; i < 101; i++) api.track("e" + i);
    api.init(options);
    const recorder = fakeRecorder();
    load(recorder);
    expect(recorder.track).toHaveBeenCalledTimes(100);
    expect(recorder.track).toHaveBeenLastCalledWith("e99");
  });
});
```

`packages/webrerun/src/server.test.tsx`:

```tsx
// @vitest-environment node
import { expect, it } from "vitest";
import { consent, identify, init, track } from "./index.js";

it("does nothing on the server", () => {
  expect(typeof window).toBe("undefined");
  expect(() => {
    init({ key: "pk_1", host: "https://rec.example.com" });
    identify({ id: "u1" });
    consent(true);
    track("signup", { plan: "pro" });
  }).not.toThrow();
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `cd packages/webrerun && pnpm test`
Expected: FAIL. Both files fail to import `./index.js` (file does not exist).

- [ ] **Step 4: Write the implementation**

`packages/webrerun/src/index.ts`:

```ts
export type User = { id?: string; name?: string; email?: string };

export type InitOptions = {
  key: string;
  host: string;
  user?: User;
  consent?: boolean;
  nonce?: string;
};

type Recorder = {
  identify(user: User): void;
  consent(granted: boolean): void;
  track(name: string, properties?: Record<string, unknown>): void;
};

type Call = { [M in keyof Recorder]: [M, Parameters<Recorder[M]>] }[keyof Recorder];

declare global {
  interface Window {
    webrerun?: Recorder;
    webrerunUser?: User;
    webrerunConsent?: boolean;
  }
}

const maxQueue = 100;
let queue: Call[] = [];
let started = false;

function run([method, args]: Call): void {
  // window.webrerun is checked by the callers.
  (window.webrerun![method] as (...values: unknown[]) => void)(...args);
}

function call(next: Call): void {
  if (typeof window === "undefined") return;
  if (window.webrerun) run(next);
  else if (queue.length < maxQueue) queue.push(next);
}

function flush(): void {
  const pending = queue;
  queue = [];
  if (window.webrerun) pending.forEach(run);
}

export function init(options: InitOptions): void {
  if (typeof window === "undefined" || started) return;
  const src = new URL("/r.js", options.host).href;
  started = true;
  if (window.webrerun) return flush();
  if (options.user) window.webrerunUser = options.user;
  if (options.consent !== undefined) window.webrerunConsent = options.consent;
  const script = document.createElement("script");
  script.async = true;
  script.src = src;
  script.dataset.key = options.key;
  if (options.nonce) script.setAttribute("nonce", options.nonce);
  script.addEventListener("load", flush);
  script.addEventListener("error", () => {
    queue = [];
  });
  document.head.appendChild(script);
}

export function identify(user: User): void {
  call(["identify", [user]]);
}

export function consent(granted: boolean): void {
  call(["consent", [granted]]);
}

export function track(name: string, properties?: Record<string, unknown>): void {
  // Omit missing properties so the recorder sees the same arguments the app passed.
  call(properties === undefined ? ["track", [name]] : ["track", [name, properties]]);
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd packages/webrerun && pnpm test`
Expected: PASS, 15 tests in 2 files.

Run: `cd packages/webrerun && pnpm build`
Expected: no errors; `dist/index.js` and `dist/index.d.ts` exist.

- [ ] **Step 6: Commit**

```bash
git add .gitignore packages/webrerun/package.json packages/webrerun/pnpm-lock.yaml packages/webrerun/tsconfig.json packages/webrerun/src/index.ts packages/webrerun/src/index.test.ts packages/webrerun/src/server.test.tsx
git commit -m "Add webrerun npm package loader" -- .gitignore packages/webrerun/package.json packages/webrerun/pnpm-lock.yaml packages/webrerun/tsconfig.json packages/webrerun/src/index.ts packages/webrerun/src/index.test.ts packages/webrerun/src/server.test.tsx
```

---

### Task 2: React component (`webrerun/react`)

**Files:**
- Create: `packages/webrerun/src/react.tsx`
- Test: `packages/webrerun/src/react.test.tsx`
- Modify: `packages/webrerun/src/server.test.tsx` (add one server render test)

**Interfaces:**
- Consumes: `init(options: InitOptions): void`, `identify(user: User): void`, `type User` from `./index.js` (Task 1).
- Produces:
  - `type WebRerunProps = { projectKey: string; host: string; user?: User; nonce?: string }`
  - `function WebRerun(props: WebRerunProps): null`

- [ ] **Step 1: Write the failing tests**

`packages/webrerun/src/react.test.tsx`:

```tsx
// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("./index.js", () => ({ init: vi.fn(), identify: vi.fn() }));

import { identify, init } from "./index.js";
import { WebRerun } from "./react.js";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const props = { projectKey: "pk_1", host: "https://rec.example.com" };

it("renders nothing and starts the recorder", () => {
  const user = { id: "u1" };
  const { container } = render(<WebRerun {...props} user={user} nonce="abc" />);
  expect(container.innerHTML).toBe("");
  expect(init).toHaveBeenCalledWith({
    key: "pk_1",
    host: "https://rec.example.com",
    user,
    nonce: "abc",
  });
});

it("does not identify without a user", () => {
  render(<WebRerun {...props} />);
  expect(identify).not.toHaveBeenCalled();
});

it("identifies again only when user values change", () => {
  const { rerender } = render(<WebRerun {...props} user={{ id: "u1", email: "a@b.com" }} />);
  expect(identify).toHaveBeenCalledTimes(1);

  rerender(<WebRerun {...props} user={{ id: "u1", email: "a@b.com" }} />);
  expect(identify).toHaveBeenCalledTimes(1);

  rerender(<WebRerun {...props} user={{ id: "u1", email: "new@b.com" }} />);
  expect(identify).toHaveBeenCalledTimes(2);
  expect(identify).toHaveBeenLastCalledWith({ id: "u1", email: "new@b.com" });
});
```

Add to the end of `packages/webrerun/src/server.test.tsx` (and add the two imports at the top):

```tsx
import { renderToString } from "react-dom/server";
import { WebRerun } from "./react.js";

it("renders nothing on the server", () => {
  expect(renderToString(<WebRerun projectKey="pk_1" host="https://rec.example.com" />)).toBe("");
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd packages/webrerun && pnpm test`
Expected: FAIL. `react.test.tsx` and `server.test.tsx` cannot import `./react.js`.

- [ ] **Step 3: Write the implementation**

`packages/webrerun/src/react.tsx`:

```tsx
"use client";

import { useEffect } from "react";
import { identify, init, type User } from "./index.js";

export type WebRerunProps = {
  projectKey: string;
  host: string;
  user?: User;
  nonce?: string;
};

export function WebRerun({ projectKey, host, user, nonce }: WebRerunProps): null {
  useEffect(() => {
    // Read user once at start; later changes go through identify below.
    init({ key: projectKey, host, user, nonce });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey, host, nonce]);

  useEffect(() => {
    if (user) identify(user);
    // Compare values, not the object: apps often pass a new object each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.name, user?.email]);

  return null;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd packages/webrerun && pnpm test`
Expected: PASS, 19 tests in 3 files.

Run: `cd packages/webrerun && pnpm build && head -1 dist/react.js`
Expected: build succeeds; first line is `"use client";`.

- [ ] **Step 5: Commit**

```bash
git add packages/webrerun/src/react.tsx packages/webrerun/src/react.test.tsx packages/webrerun/src/server.test.tsx
git commit -m "Add WebRerun React component" -- packages/webrerun/src/react.tsx packages/webrerun/src/react.test.tsx packages/webrerun/src/server.test.tsx
```

---

### Task 3: README and package check

**Files:**
- Create: `packages/webrerun/README.md`
- Modify: `README.md` (Quick start step 3)

**Interfaces:**
- Consumes: the public API from Tasks 1 and 2.
- Produces: nothing used by code.

- [ ] **Step 1: Write `packages/webrerun/README.md`**

````markdown
# webrerun

Load the [WebRerun](https://github.com/shahriyardx/webrerun) session recorder in
any web app. The package is about 1 KB. It loads `r.js` from your own WebRerun
server, so the recorder always matches your server version.

```sh
npm i webrerun
```

Get the project key and host from your project in WebRerun **Admin**. Your
site's Content Security Policy must allow the host in `script-src`.

## Any framework

```ts
import { init, identify, consent, track } from "webrerun";

init({ key: "PROJECT_KEY", host: "https://rec.example.com" });

identify({ id: "u_123", name: "Ada", email: "ada@example.com" });
consent(true);
track("signup", { plan: "pro" });
```

- `init` does nothing on the server, so it is safe with server-side rendering.
- Only the first `init` call has an effect.
- Calls made before the recorder loads are kept (up to 100) and run once it loads.
- Options: `key`, `host`, `user`, `consent`, `nonce` (CSP nonce for the script tag).

## Next.js (App Router)

```tsx
// app/layout.tsx
import { WebRerun } from "webrerun/react";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <WebRerun projectKey="PROJECT_KEY" host="https://rec.example.com" />
        {children}
      </body>
    </html>
  );
}
```

Pass `user={{ id, name, email }}` to identify the signed-in user. With a nonce
based CSP, pass `nonce` from the request headers.

## React (Vite) and TanStack Start

Render `<WebRerun projectKey="PROJECT_KEY" host="https://rec.example.com" />`
once in your root component or root route.

## Vue

```ts
// main.ts
import { createApp } from "vue";
import { init } from "webrerun";
import App from "./App.vue";

createApp(App).mount("#app");
init({ key: "PROJECT_KEY", host: "https://rec.example.com" });
```

## Nuxt

```ts
// plugins/webrerun.client.ts
import { init } from "webrerun";

export default defineNuxtPlugin(() => {
  init({ key: "PROJECT_KEY", host: "https://rec.example.com" });
});
```

## Svelte and SvelteKit

```svelte
<!-- src/routes/+layout.svelte -->
<script>
  import { onMount } from "svelte";
  import { init } from "webrerun";

  onMount(() => init({ key: "PROJECT_KEY", host: "https://rec.example.com" }));
</script>

<slot />
```
````

- [ ] **Step 2: Update the root `README.md`**

Replace Quick start step 3:

```
3. Copy the project's recorder snippet into your site and visit a page to start recording.
```

with:

```
3. Copy the project's recorder snippet into your site, or use the
   [`webrerun` npm package](packages/webrerun/README.md), and visit a page to
   start recording.
```

- [ ] **Step 3: Check the built package**

Run: `cd packages/webrerun && pnpm test && pnpm build`
Expected: 19 tests PASS; build succeeds.

Run: `cd packages/webrerun && node -e "import('./dist/index.js').then(m => { m.init({ key: 'k', host: 'https://x.test' }); m.track('a'); console.log('server ok'); })"`
Expected: prints `server ok`.

Run: `cd packages/webrerun && npm pack --dry-run 2>&1 | grep -E "dist/|README|package.json|total files"`
Expected: lists `README.md`, `package.json`, `dist/index.js`, `dist/index.d.ts`, `dist/react.js`, `dist/react.d.ts`; no `src/` or test files.

Run: `cd packages/webrerun && gzip -c dist/index.js | wc -c`
Expected: under 1500 bytes.

- [ ] **Step 4: Commit**

```bash
git add packages/webrerun/README.md README.md
git commit -m "Document the webrerun npm package" -- packages/webrerun/README.md README.md
```

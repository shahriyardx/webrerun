# `webrerun` npm package — design

Date: 2026-12-10. Status: approved in chat, pending spec review.

## Goal

A developer adds WebRerun to a React, Next.js, Vue, TanStack Start, or Svelte
app with `npm i webrerun` and one call. It must be safe during server-side
rendering (SSR) and add almost nothing to the app bundle.

Success:

- One import and one `init()` call starts recording in every framework above.
- Importing or calling the package on the server never throws and never touches
  `window` or `document`.
- `identify`, `consent`, and `track` work when called before the recorder has
  loaded.
- The recorder code always matches the WebRerun server version.

## Decision: small loader, not a bundled recorder

The package injects the existing `r.js` script tag served by the user's WebRerun
server. It does not ship rrweb or `recorder.js`.

Chosen because the recorder stays versioned with the server, `recorder.js` needs
no change, and the package stays around 1 KB. Cost: the site's CSP must allow
the WebRerun host in `script-src` (the same as the plain script tag today).

## Package layout

```
packages/webrerun/
  package.json        name "webrerun", type "module", zero dependencies
  tsconfig.json
  README.md           per-framework snippets
  src/index.ts        init, identify, consent, track
  src/react.tsx       <WebRerun /> client component
  src/index.test.ts
  src/react.test.tsx
```

`package.json` `exports`:

- `"."` → `dist/index.js` + `dist/index.d.ts`
- `"./react"` → `dist/react.js` + `dist/react.d.ts`

`react` is an optional peer dependency (`peerDependenciesMeta.react.optional`).
Build is `tsc` only (ESM + `.d.ts`). No bundler. `sideEffects: false`.

## Core API (`webrerun`)

```ts
type User = { id?: string; name?: string; email?: string };

init(options: {
  key: string;        // project key
  host: string;       // WebRerun ingest origin, e.g. "https://rec.example.com"
  user?: User;
  consent?: boolean;
  nonce?: string;     // CSP nonce for the script tag
}): void;

identify(user: User): void;
consent(granted: boolean): void;
track(name: string, properties?: Record<string, unknown>): void;
```

### `init` behavior

1. If `typeof window === "undefined"`: return (SSR no-op).
2. If `init` already ran in this page, or `window.webrerun` already exists
   (the plain script tag is also on the page): return.
3. If `options.user` is set, assign `window.webrerunUser`. If
   `options.consent` is set, assign `window.webrerunConsent`. The recorder reads
   both once at start, so they must be set before the script runs.
4. Append to `document.head` a `<script>` with `async`,
   `src = new URL("/r.js", host)`, `data-key = key`, and `nonce` when given.
5. On the script's `load` event, replay queued calls against `window.webrerun`
   in call order, then clear the queue. On `error`, clear the queue. Never throw.

The loader must not define `window.webrerun` itself: `recorder.js` exits early
when `window.webrerun` already exists.

### `identify`, `consent`, `track`

- On the server: no-op.
- If `window.webrerun` exists: call the matching method directly.
- Otherwise: push `[method, args]` onto a module-level queue. Cap the queue at
  100 entries; drop further calls. Calls made before `init` are kept and replayed
  after `init` loads the script.

Input validation stays in `recorder.js`; the loader passes arguments through.

## React component (`webrerun/react`)

```tsx
"use client";
<WebRerun projectKey="KEY" host="https://rec.example.com" user={user} nonce={nonce} />
```

- File starts with `"use client"` so it can sit in a Next.js App Router
  server `layout.tsx`. `tsc` keeps the directive in the output.
- `useEffect` on mount calls `init({ key: projectKey, host, user, nonce })`.
- A second `useEffect` keyed on `user?.id`, `user?.name`, `user?.email` calls
  `identify(user)` when `user` is set.
- Renders `null`.

## Other frameworks

No extra packages. The README shows where to call `init()`:

- Vue: `main.ts` after `createApp`.
- Nuxt: a `plugins/webrerun.client.ts` plugin.
- Svelte / SvelteKit: `onMount` in the root `+layout.svelte`.
- TanStack Start: `useEffect` in the root route component, or `webrerun/react`.
- Next.js: `<WebRerun />` in `app/layout.tsx`.

## Testing

vitest with the jsdom environment, in the package.

- Server: with no `window`, `init`, `identify`, `consent`, `track` do not throw
  and add nothing.
- `init` adds one script tag with the right `src`, `data-key`, `async`, `nonce`.
- Second `init` adds no second tag.
- `init` sets `window.webrerunUser` and `window.webrerunConsent` before the tag.
- Calls before load are replayed in order on `load`, with a fake
  `window.webrerun`.
- Calls after load go straight to `window.webrerun`.
- Queue cap: the 101st call is dropped.
- React: renders nothing, calls `init` once, calls `identify` when `user`
  changes.

## Out of scope

- The npm snippet in the dashboard Admin page (UI change; mockup first).
- Publishing to npm and a release workflow (the user runs `npm publish`).
- Vue, Svelte, or Solid wrapper packages.
- Bundling the recorder into the package.

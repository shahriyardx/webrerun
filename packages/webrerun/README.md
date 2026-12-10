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

## License

MIT. The WebRerun server and the `r.js` recorder it serves are AGPL-3.0-only.

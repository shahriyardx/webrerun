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
  if (window.webrerun) {
    // The recorder can appear without our load event (plain tag on the page): replay older calls first.
    flush();
    run(next);
  } else if (queue.length < maxQueue) queue.push(next);
}

function flush(): void {
  const pending = queue;
  queue = [];
  if (window.webrerun) pending.forEach(run);
}

export function init(options: InitOptions): void {
  if (typeof window === "undefined" || started) return;
  let src: string;
  try {
    src = new URL("/r.js", options.host).href;
  } catch {
    // A bad host must not break the page; leave started false so a fixed call can retry.
    console.warn(`webrerun: invalid host ${JSON.stringify(options.host)}; expected a URL like "https://rec.example.com".`);
    return;
  }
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

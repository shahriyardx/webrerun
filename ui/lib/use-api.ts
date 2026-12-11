import { useEffect, useState, useSyncExternalStore } from "react";

import { api, ApiError } from "./http";

// refresh() makes every mounted useApi load again, like a server re-render after a change.
let version = 0;
const listeners = new Set<() => void>();

export function refresh() {
  version++;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

type State<T> = { path: string; data?: T; error?: ApiError };

/**
 * GETs `path` (null skips the request). Data stays on screen while refresh() reloads it;
 * a new path shows `loading` until its own answer arrives.
 */
export function useApi<T>(path: string | null) {
  const current = useSyncExternalStore(subscribe, () => version);
  const [state, setState] = useState<State<T>>();
  useEffect(() => {
    if (path === null) return;
    const abort = new AbortController();
    api<T>(path, { signal: abort.signal }).then(
      (data) => setState({ path, data }),
      (error: unknown) => {
        if (abort.signal.aborted) return;
        setState({ path, error: error instanceof ApiError ? error : new ApiError(0, "The page could not be loaded.") });
      },
    );
    return () => abort.abort();
  }, [path, current]);
  const mine = state?.path === path ? state : undefined;
  return { data: mine?.data, error: mine?.error, loading: path !== null && !mine };
}

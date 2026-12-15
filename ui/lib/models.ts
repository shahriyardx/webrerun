export interface Project {
  id: string;
  key: string;
  name: string;
  origins: string[];
  sample_rate: number;
  mask_inputs: boolean;
  network_bodies: boolean;
  other_site_requests?: boolean;
  recording_mode?: "all" | "on_error";
  require_identity?: boolean;
  require_consent?: boolean;
  path_prefixes?: string[];
  backend_session_header?: boolean;
}

export interface Session {
  project_id: string;
  session_id: string;
  started_at: number;
  last_seen: number;
  user_id: string;
  name: string;
  email: string;
  browser: string;
  os: string;
  device: string;
  width: number;
  height: number;
  pages: number;
  errors: number;
  failed: number;
  bytes: number;
  urls: string[];
  live: boolean;
}

export interface SessionPage {
  sessions: Session[];
  cursor: string;
}

export interface Log {
  ts: number;
  level: string;
  message: string;
  mapped_message?: string;
}

export interface NetworkRequest {
  ts: number;
  method: string;
  url: string;
  status: number;
  duration: number;
  size: number;
  error: string;
  request_body: string;
  response_body: string;
}

export interface PageView {
  ts: number;
  url: string;
  title: string;
}

export type Signal = {
  ts: number;
  name: string;
  properties: Record<string, string | number | boolean | null>;
  value: number;
  page_ts: number;
  url: string;
} & ({ kind: "rage_click" | "dead_click" | "custom_event" } | { kind: "lcp" | "cls" | "inp" });

/** GET /api/meta: how this installation is reached. */
export interface Meta {
  ingest_url: string;
  ui_origin: string;
  trust_proxy: boolean;
}

export interface Settings {
  idle_minutes: number;
  retention_days: number;
  part_minutes: number;
  part_mb: number;
  session_mb: number;
}

export const roleLabels = { owner: "Owner", admin: "Admin", viewer: "Viewer" } as const;
export type Role = keyof typeof roleLabels;

export interface Member {
  id: string;
  traits: { email: string };
  role: Role | "";
  project_ids: string[];
  /** When the member was added; missing from servers before v0.0.2. */
  created_at?: string;
}

export type CurrentUser = Member & { role: Role };

/** True for ids the API could issue; anything else is a page that cannot exist. */
export function validSession(project: string, session: string) {
  return /^[0-9a-f]{12}$/.test(project) && /^[A-Za-z0-9_-]{16,64}$/.test(session);
}

export function sessionPath(project: string, session: string) {
  if (!validSession(project, session)) throw new Error("Not a recording id: " + project + "/" + session);
  return project + "/" + session;
}

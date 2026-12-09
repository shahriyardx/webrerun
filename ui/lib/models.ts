import { notFound } from "next/navigation";

export interface Project {
  id: string;
  key: string;
  name: string;
  origins: string[];
  sample_rate: number;
  mask_inputs: boolean;
  network_bodies: boolean;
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

export interface Settings {
  idle_minutes: number;
  retention_days: number;
  part_minutes: number;
  part_mb: number;
  session_mb: number;
}

export interface Admin {
  id: string;
  traits: { email: string };
}

// notFound() makes pages, route handlers and server actions answer 404 for ids the API could never issue.
export function sessionPath(project: string, session: string) {
  if (!/^[0-9a-f]{12}$/.test(project) || !/^[A-Za-z0-9_-]{16,64}$/.test(session)) notFound();
  return project + "/" + session;
}

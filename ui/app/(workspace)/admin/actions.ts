import { api, apiMessage } from "@/lib/http";
import { refresh } from "@/lib/use-api";
import { formText, readMemberAccess, readSettings } from "./form-data";

export interface FormState {
  error?: string;
  message?: string;
  skipped?: string[];
}

async function mutate(path: string, method: string, body: unknown, message: string): Promise<FormState> {
  try {
    await api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    refresh();
    return { message };
  } catch (error) {
    return { error: apiMessage(error) };
  }
}

export async function saveSettings(_state: FormState, form: FormData): Promise<FormState> {
  let settings;
  try {
    settings = readSettings(form);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Invalid recording settings." };
  }
  return mutate("/api/settings", "PUT", settings, "Settings saved.");
}

export async function saveProject(id: string, _state: FormState, form: FormData): Promise<FormState> {
  const rate = Number(formText(form, "sample_rate"));
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) return { error: "Record rate must be between 0% and 100%." };
  return mutate(id ? "/api/projects/" + encodeURIComponent(id) : "/api/projects", id ? "PUT" : "POST", {
    name: formText(form, "name"),
    origins: formText(form, "origins").split(/[\s,]+/).filter(Boolean),
    sample_rate: rate,
    mask_inputs: form.has("mask_inputs"),
    network_bodies: form.has("network_bodies"),
    recording_mode: formText(form, "recording_mode") || "all",
    require_identity: form.has("require_identity"),
    require_consent: form.has("require_consent"),
    path_prefixes: formText(form, "path_prefixes").split(/\r?\n/).map((path) => path.trim()).filter(Boolean),
    backend_session_header: form.has("backend_session_header"),
  }, id ? "Project saved." : "Project created.");
}

export async function deleteProject(id: string): Promise<FormState> {
  return mutate("/api/projects/" + encodeURIComponent(id), "DELETE", undefined, "Project deleted.");
}

export async function addMember(_state: FormState, form: FormData): Promise<FormState> {
  let access;
  try {
    access = readMemberAccess(form);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Invalid member access." };
  }
  return mutate("/api/admins", "POST", {
    email: formText(form, "email").trim(),
    password: formText(form, "password"),
    ...access,
  }, "Member added.");
}

export async function saveMemberAccess(id: string, _state: FormState, form: FormData): Promise<FormState> {
  let access;
  try {
    access = readMemberAccess(form);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Invalid member access." };
  }
  return mutate("/api/admins/" + encodeURIComponent(id), "PUT", access, "Member access saved.");
}

export async function removeMember(id: string): Promise<FormState> {
  return mutate("/api/admins/" + encodeURIComponent(id), "DELETE", undefined, "Member removed.");
}

export async function resetPassword(id: string, _state: FormState, form: FormData): Promise<FormState> {
  return mutate("/api/admins/" + encodeURIComponent(id) + "/password", "PUT", { password: formText(form, "password") }, "Password reset.");
}

export async function deleteUser(_state: FormState, form: FormData): Promise<FormState> {
  const field = formText(form, "identity_type") === "email" ? "email" : "user_id";
  try {
    const result = await api<{ deleted: number; skipped: string[] }>("/api/users/delete", {
      method: "POST",
      body: JSON.stringify({ project: formText(form, "project"), [field]: formText(form, "identifier").trim() }),
    });
    refresh();
    return {
      message: "Deleted " + result.deleted + (result.deleted === 1 ? " session." : " sessions."),
      skipped: result.skipped,
    };
  } catch (error) {
    return { error: apiMessage(error) };
  }
}

import { api, ApiError, apiMessage } from "@/lib/http";
import type { Settings } from "@/lib/models";
import { refresh } from "@/lib/use-api";
import type { Access, NewMember, ProjectBody, UserDelete } from "./form-data";

export interface FormState {
  error?: string;
  /** HTTP status of a failed request, so a form can put the error under the field it belongs to. */
  status?: number;
  message?: string;
  skipped?: string[];
}

async function mutate(path: string, method: string, body: unknown, message: string): Promise<FormState> {
  try {
    await api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    refresh();
    return { message };
  } catch (error) {
    return { error: apiMessage(error), status: error instanceof ApiError ? error.status : undefined };
  }
}

export async function saveSettings(settings: Settings): Promise<FormState> {
  return mutate("/api/settings", "PUT", settings, "Settings saved.");
}

export async function saveProject(id: string, project: ProjectBody): Promise<FormState> {
  return mutate(id ? "/api/projects/" + encodeURIComponent(id) : "/api/projects", id ? "PUT" : "POST", project, id ? "Project saved." : "Project created.");
}

export async function deleteProject(id: string): Promise<FormState> {
  return mutate("/api/projects/" + encodeURIComponent(id), "DELETE", undefined, "Project deleted.");
}

export async function addMember(member: NewMember): Promise<FormState> {
  return mutate("/api/admins", "POST", member, "Member added.");
}

export async function saveMemberAccess(id: string, access: Access): Promise<FormState> {
  return mutate("/api/admins/" + encodeURIComponent(id), "PUT", access, "Member access saved.");
}

export async function removeMember(id: string): Promise<FormState> {
  return mutate("/api/admins/" + encodeURIComponent(id), "DELETE", undefined, "Member removed.");
}

export async function resetPassword(id: string, password: string): Promise<FormState> {
  return mutate("/api/admins/" + encodeURIComponent(id) + "/password", "PUT", { password }, "Password reset.");
}

export async function deleteUser({ project, identity_type, identifier }: UserDelete): Promise<FormState> {
  try {
    const result = await api<{ deleted: number; skipped: string[] }>("/api/users/delete", {
      method: "POST",
      body: JSON.stringify({ project, [identity_type]: identifier }),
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

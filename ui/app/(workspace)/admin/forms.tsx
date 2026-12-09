"use client";

import { useActionState, useId, useState } from "react";
import { Check, Copy, Trash2 } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Project, Settings } from "@/lib/models";
import { addAdmin, deleteProject, deleteUser, removeAdmin, saveProject, saveSettings, type FormState } from "./actions";
import { settingFields } from "./form-data";

function Feedback({ state }: { state: FormState }) {
  if (state.error) return <Alert variant="destructive"><AlertDescription>{state.error}</AlertDescription></Alert>;
  if (!state.message) return null;
  return (
    <div role="status" className="text-sm">
      <p>{state.message}</p>
      {Boolean(state.skipped?.length) && <>
        <p className="mb-1 mt-2 font-semibold">Skipped live sessions</p>
        <ul className="list-inside list-disc break-all font-mono text-xs">{state.skipped?.map((id, index) => <li key={id + index}>{id}</li>)}</ul>
      </>}
    </div>
  );
}

export function SettingsForm({ settings }: { settings: Settings }) {
  const [state, action, pending] = useActionState(saveSettings, {});
  return (
    <form action={action} className="grid gap-4">
      <FieldGroup className="grid gap-3 sm:grid-cols-2">
        {settingFields.map(({ label, name, min, max, unit }) => (
          <Field key={name}>
            <FieldLabel htmlFor={name}>{label} ({unit})</FieldLabel>
            <Input id={name} name={name} type="number" min={min} max={max} required defaultValue={settings[name]} />
          </Field>
        ))}
      </FieldGroup>
      <Feedback state={state} />
      <Button type="submit" className="w-fit" disabled={pending}>{pending ? "Saving…" : "Save settings"}</Button>
    </form>
  );
}

export function ProjectForm({ project }: { project?: Project }) {
  const id = useId();
  const [state, action, pending] = useActionState(saveProject.bind(null, project?.id ?? ""), {});
  return (
    <form action={action} className="grid gap-4">
      <FieldGroup className="gap-3">
        <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
          <Field>
            <FieldLabel htmlFor={id + "-name"}>Project name</FieldLabel>
            <Input id={id + "-name"} name="name" required maxLength={128} defaultValue={project?.name} placeholder="Customer portal" />
          </Field>
          <Field>
            <FieldLabel htmlFor={id + "-rate"}>Record rate (%)</FieldLabel>
            <Input id={id + "-rate"} name="sample_rate" type="number" min="0" max="100" step="any" required defaultValue={project?.sample_rate ?? 100} />
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor={id + "-origins"}>Allowed websites</FieldLabel>
          <Textarea id={id + "-origins"} name="origins" rows={2} required defaultValue={project?.origins.join("\n")} placeholder="https://app.example.com" aria-describedby={id + "-origins-hint"} />
          <FieldDescription id={id + "-origins-hint"}>One origin per line, including the scheme and port if present.</FieldDescription>
        </Field>
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="mask_inputs" defaultChecked={project?.mask_inputs ?? true} /> Mask input values</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="network_bodies" defaultChecked={project?.network_bodies ?? false} /> Save text request and response bodies</label>
        </div>
      </FieldGroup>
      <Feedback state={state} />
      <Button type="submit" className="w-fit" disabled={pending}>{pending ? "Saving…" : project ? "Save project" : "Create project"}</Button>
    </form>
  );
}

export function CopySnippet({ name, code }: { name: string; code: string }) {
  const [status, setStatus] = useState("");
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-sm font-semibold">{name}</h4>
        <Button type="button" variant="outline" size="sm" aria-label={"Copy " + name.toLowerCase()} onClick={async () => {
          try {
            await navigator.clipboard.writeText(code);
            setStatus("Copied");
          } catch {
            setStatus("Select the snippet to copy it.");
          }
        }}>{status === "Copied" ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}{status === "Copied" ? "Copied" : "Copy"}</Button>
      </div>
      <pre className="wrap-anywhere select-all whitespace-pre-wrap rounded-lg bg-muted p-3 font-mono text-xs">{code}</pre>
      <span role="status" className={status === "Copied" ? "sr-only" : "text-xs text-muted-foreground"}>{status}</span>
    </div>
  );
}

export function RemoveButton({ id, kind }: { id: string; kind: "administrator" | "project" }) {
  const [state, action, pending] = useActionState(async () => kind === "project" ? deleteProject(id) : removeAdmin(id), {});
  return (
    <form action={action} className="grid gap-2" onSubmit={(event) => {
      if (!window.confirm("Remove this " + kind + "?")) event.preventDefault();
    }}>
      <Button type="submit" variant="destructive" size="sm" className="w-fit" disabled={pending}>
        <Trash2 data-icon="inline-start" /> {pending ? "Removing…" : "Remove " + kind}
      </Button>
      <Feedback state={state} />
    </form>
  );
}

export function AdminForm() {
  const [state, action, pending] = useActionState(addAdmin, {});
  return (
    <form action={action} className="grid gap-3">
      <FieldGroup className="gap-3">
        <Field>
          <FieldLabel htmlFor="admin-email">Administrator email</FieldLabel>
          <Input id="admin-email" name="email" type="email" required autoComplete="off" />
        </Field>
        <Field>
          <FieldLabel htmlFor="admin-password">Initial password</FieldLabel>
          <Input id="admin-password" name="password" type="password" required minLength={8} autoComplete="new-password" />
        </Field>
      </FieldGroup>
      <Feedback state={state} />
      <Button type="submit" className="w-fit" disabled={pending}>{pending ? "Adding…" : "Add administrator"}</Button>
    </form>
  );
}

export function UserDeleteForm({ projects }: { projects: Project[] }) {
  const [state, action, pending] = useActionState(deleteUser, {});
  if (!projects.length) return <p className="text-sm text-muted-foreground">Create a project before deleting user recordings.</p>;
  return (
    <form action={action} className="grid gap-3" onSubmit={(event) => {
      if (!window.confirm("Delete this user’s ended recordings from the selected project?")) event.preventDefault();
    }}>
      <FieldGroup className="gap-3">
        <Field>
          <FieldLabel htmlFor="delete-project">Project</FieldLabel>
          <select id="delete-project" name="project" className="input-select" required>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-[9rem_1fr]">
          <Field>
            <FieldLabel htmlFor="identity-type">Match by</FieldLabel>
            <select id="identity-type" name="identity_type" className="input-select">
              <option value="user_id">User ID</option>
              <option value="email">Email</option>
            </select>
          </Field>
          <Field>
            <FieldLabel htmlFor="identifier">User ID or email</FieldLabel>
            <Input id="identifier" name="identifier" required maxLength={512} />
          </Field>
        </div>
      </FieldGroup>
      <Feedback state={state} />
      <Button type="submit" variant="destructive" className="w-fit" disabled={pending}><Trash2 data-icon="inline-start" />{pending ? "Deleting…" : "Delete user recordings"}</Button>
    </form>
  );
}

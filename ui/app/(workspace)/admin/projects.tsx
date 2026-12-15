import { useEffect, useId, useState } from "react";
import { Controller, useForm, type UseFormReturn } from "react-hook-form";
import {
  Check, ChevronDown, ChevronUp, Code, CodeXml, FileCode, Globe, Info, Key, Laptop, Link, Package, Plus,
  SquareTerminal, Trash2, User, X,
} from "lucide-react";
import { cn } from "@/lib/utils";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { formatBytes } from "@/lib/format";
import { FieldMessage, invalid, useZodForm } from "@/lib/form";
import type { Project } from "@/lib/models";
import { deleteProject, saveProject, type FormState } from "./actions";
import {
  identifySnippet, npmInstall, npmSnippet, projectFields, projectSchema, reactSnippet, recorderSnippet, words,
  type ProjectBody, type ProjectFields,
} from "./form-data";
import {
  CodeBlock, CopyButton, FooterStatus, IconInput, RadioCards, Section, SectionFooter, SectionHeader, Segmented, SettingGroup, SettingRow, SwitchRow,
  fieldSurface, hint, noSpinner,
} from "./parts";
import { SourceMapCard } from "./source-maps";

export type ProjectStats = Record<string, { sessions: number; bytes: number }>;

export function ProjectsPanel({ projects, owner, stats, ingest, children }: {
  projects: Project[]; owner: boolean; stats?: ProjectStats; ingest: string;
  /** Extra Danger zone rows (admins get the user-recordings deletion here). */
  children?: React.ReactNode;
}) {
  // A project id, "new", or "name:<name>" right after creating one (the action does not return the id).
  const [selected, setSelected] = useState(projects.length ? projects[0].id : "new");
  const current = selected === "new" && owner ? undefined : projects.findLast((p) => p.id === selected || "name:" + p.name === selected) ?? projects[0];
  const creating = owner && !current;
  const recorded = current && stats ? stats[current.id] ?? { sessions: 0, bytes: 0 } : undefined;
  const removable = owner && current;
  const danger = (removable || children) && (
    <Section className="@container">
      <SectionHeader title={<span className="text-destructive">Danger zone</span>} />
      <SettingGroup>
        {removable && (
          <SettingRow title="Remove this project" description={<>Removes {current.name} and its settings. You are asked to confirm first.</>} className="justify-items-end">
            <RemoveProjectButton id={current.id} />
          </SettingRow>
        )}
        {children}
      </SettingGroup>
    </Section>
  );

  return (
    <div id="projects" className="mx-auto grid w-full max-w-[960px] min-w-0 content-start gap-4">
      {/* Page header: title and the project's facts left; the project picker and New project right. */}
      <div className="mt-2 mb-1 flex flex-wrap items-end gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl leading-[1.1] font-semibold tracking-[-0.02em]">Projects</h1>
          {(current || creating) && (
            <p className="mt-1.5 flex flex-wrap gap-x-2 text-[13px] text-muted-foreground">
              {current ? <>
                <span>Project ID <span className="font-mono text-[12.5px] text-foreground">{current.id}</span></span>
                {recorded && <><span aria-hidden>·</span><span>{recorded.sessions.toLocaleString("en")} {recorded.sessions === 1 ? "session" : "sessions"}</span></>}
                {recorded?.sessions ? <><span aria-hidden>·</span><span>{formatBytes(recorded.bytes)}</span></> : null}
              </> : "New project"}
            </p>
          )}
        </div>
        <div className="ml-auto flex min-w-0 items-center gap-2 max-sm:w-full">
          {projects.length > 0 && <Select aria-label="Project" className="h-8 w-60 max-w-full px-3.5 text-[13.5px] max-sm:h-10 max-sm:w-auto max-sm:min-w-0 max-sm:flex-1" value={current?.id ?? ""} placeholder="New project"
            options={projects.map((project) => ({ value: project.id, label: project.name }))} onValueChange={setSelected} />}
          {owner && current && <Button variant="outline" size="sm" className="max-sm:size-10 max-sm:shrink-0 max-sm:p-0!" onClick={() => setSelected("new")}>
            <Plus data-icon="inline-start" className="max-sm:m-0" /><span className="max-sm:sr-only">New project</span>
          </Button>}
        </div>
      </div>
      {!projects.length && !owner && <p className="text-[13px] text-muted-foreground">No projects assigned.</p>}
      {creating && <ProjectEditor key="new" onCreated={(name) => setSelected("name:" + name)} />}
      {current ? (
        <ProjectEditor key={current.id} project={current} ingest={ingest} sessions={recorded?.sessions}>
          <SourceMapCard project={current} />
          {danger}
        </ProjectEditor>
      ) : danger}
    </div>
  );
}

const DANGER =
  "bg-(--quiet-bg) text-destructive shadow-[0_0_0_1px_color-mix(in_srgb,var(--destructive)_30%,transparent)] hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/15";

function RemoveProjectButton({ id }: { id: string }) {
  const [state, setState] = useState<FormState>({});
  const form = useForm();
  const pending = form.formState.isSubmitting;
  const submit = form.handleSubmit(async () => {
    if (window.confirm("Remove this project?")) setState(await deleteProject(id));
  });
  return (
    <form onSubmit={submit} noValidate className="grid justify-items-end gap-1.5">
      <Button type="submit" variant="ghost" size="sm" className={DANGER} disabled={pending}>
        <Trash2 data-icon="inline-start" className="text-destructive" />{pending ? "Removing…" : "Remove project"}
      </Button>
      {state.error && <p role="alert" className="text-[13px] text-destructive">{state.error}</p>}
    </form>
  );
}

type ProjectForm = UseFormReturn<ProjectFields, unknown, ProjectBody>;
type ToggleField = "require_identity" | "require_consent" | "backend_session_header" | "mask_inputs" | "network_bodies" | "other_site_requests";

/** Row titles, also used to say in the save bar what changed (`origin` and `path` are the text still in their boxes). */
const titles = {
  name: "Project name", origins: "Allowed websites", origin: "Allowed websites", sample_rate: "Record rate", recording_mode: "Capture mode",
  path_prefixes: "Page paths", path: "Page paths", require_identity: "Require an identified user", require_consent: "Require recording consent",
  backend_session_header: "Send a session ID header to the site’s backend", mask_inputs: "Mask input values",
  network_bodies: "Save text request and response bodies", other_site_requests: "Record requests to other sites",
} satisfies Record<keyof ProjectFields, string>;

/**
 * The project's settings. A saved project also gets its install card above and `children` (source maps, danger zone)
 * below, then a save bar that only appears once something changed and sticks to the bottom of the window.
 */
function ProjectEditor({ project, ingest, sessions, onCreated, children }: {
  project?: Project; ingest?: string; sessions?: number; onCreated?: (name: string) => void; children?: React.ReactNode;
}) {
  const id = useId();
  const [state, setState] = useState<FormState>({});
  const form = useZodForm(projectSchema, projectFields(project));
  const { control, formState: { errors, isDirty, dirtyFields, isSubmitting: pending } } = form;
  const dirty = (...names: (keyof ProjectFields)[]) => !!project && names.some((name) => name in dirtyFields);
  const changed = [...new Set(Object.keys(dirtyFields).map((name) => titles[name as keyof ProjectFields]))];
  // The save bar keeps "Project saved." on screen for a moment after it is no longer needed.
  useEffect(() => {
    if (!state.message) return;
    const timer = setTimeout(() => setState({}), 3000);
    return () => clearTimeout(timer);
  }, [state.message]);
  const submit = form.handleSubmit(async (values) => {
    const next = await saveProject(project?.id ?? "", values);
    // The server names the origin it rejects; that belongs under the websites box.
    if (next.error?.startsWith("invalid origin")) form.setError("origin", { message: next.error }, { shouldFocus: true });
    else setState(next);
    if (next.error) return;
    form.reset(projectFields(values));
    if (!project) onCreated?.(values.name);
  });
  const discard = () => { form.reset(); setState({}); };
  const toggle = (name: ToggleField, description: React.ReactNode) => (
    <Controller control={control} name={name} render={({ field }) => (
      <SwitchRow title={titles[name]} description={description} checked={field.value} onCheckedChange={field.onChange} changed={dirty(name)} />
    )} />
  );

  return <>
    {project?.key && ingest && <InstallCard id={id} ingest={ingest} projectKey={project.key} sessions={sessions} />}
    {!project && (
      <p className="flex items-center gap-2 rounded-menu bg-surface-box px-4 py-3 text-[13px] text-muted-foreground">
        <Info className="size-[18px] shrink-0" />The install code and project key appear here once the project is created.
      </p>
    )}
    <Section className="@container">
      {project
        ? <SectionHeader title="Settings" description="Changes apply to sessions that start after you save." />
        : <SectionHeader title="New project" description="Name it and add the websites it records. Everything else can stay as it is." />}
      <form id={id + "-form"} onSubmit={submit} noValidate>
        <SettingGroup title="General">
          <SettingRow title={titles.name} htmlFor={id + "-name"} description="Shown in the project switcher and on every session." changed={dirty("name")}>
            <div className="max-w-[360px]">
              <IconInput id={id + "-name"} placeholder="Customer portal" {...invalid(id + "-name", errors.name)} {...form.register("name")} />
              <FieldMessage id={id + "-name"} error={errors.name} />
            </div>
          </SettingRow>
          <SettingRow title={titles.origins} htmlFor={id + "-origins"} changed={dirty("origins", "origin")}
            description="The recorder only runs on these origins. Include the scheme, and the port if there is one.">
            <OriginsField id={id + "-origins"} form={form} />
          </SettingRow>
        </SettingGroup>
        <SettingGroup title="Recording">
          <SettingRow title={titles.sample_rate} htmlFor={id + "-rate"} changed={dirty("sample_rate")}
            description="Share of eligible visits that get recorded. Lower it to save storage on busy sites.">
            <RateField id={id + "-rate"} form={form} />
          </SettingRow>
          <SettingRow title={titles.recording_mode} description="Record every eligible visit, or upload one only when an error occurs." changed={dirty("recording_mode")}>
            <Controller control={control} name="recording_mode" render={({ field }) => (
              <RadioCards name={id + "-recording-mode"} label="Capture mode" value={field.value} onValueChange={field.onChange} options={[
                { value: "all", label: "Record eligible sessions", description: "Every eligible visit is recorded." },
                { value: "on_error", label: "Upload when an error occurs", description: "Keep a short buffer and send it only after an error." },
              ]} />
            )} />
          </SettingRow>
          <SettingRow title={titles.path_prefixes} description="Each path includes its subpaths. Leave empty to record every allowed page." changed={dirty("path_prefixes", "path")}>
            <PathsField id={id + "-path"} form={form} />
          </SettingRow>
          {toggle("require_identity", <>Only record after <code>webrerun.identify()</code> is called.</>)}
          {toggle("require_consent", "Wait for your site to signal the visitor agreed to be recorded.")}
          {toggle("backend_session_header", "Lets your server logs link back to the replay.")}
          {toggle("other_site_requests", "Off: requests to other websites, like analytics and ad trackers, are not recorded, so their failures do not show as yours. Requests to your own site and its subdomains are always recorded.")}
        </SettingGroup>
        <SettingGroup title="Privacy">
          {toggle("mask_inputs", "Typed text is replaced with ••• before it is sent.")}
          {toggle("network_bodies", "Shows payloads in the Network tab. May include personal data.")}
        </SettingGroup>
        {!project && (
          <SectionFooter actions={<>
            <Button type="button" variant="outline" size="sm" disabled={!isDirty || pending} onClick={discard}>Discard</Button>
            <Button type="submit" size="sm" disabled={pending}><Check data-icon="inline-start" />{pending ? "Creating…" : "Create project"}</Button>
          </>}>
            <FooterStatus state={state}>You can change all of this later.</FooterStatus>
          </SectionFooter>
        )}
      </form>
    </Section>
    {children}
    {project && (isDirty || state.message) && (
      <div className="sticky bottom-4 z-20 flex flex-wrap items-center gap-2.5 rounded-menu bg-popover py-2.5 pr-3 pl-[18px] text-[13px] shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_10%,transparent),0_12px_32px_-12px_rgb(0_0_0/0.45)] animate-in fade-in-0 slide-in-from-bottom-2 duration-200">
        {isDirty ? <>
          <FooterStatus state={{ error: state.error }}>
            <span className="size-[7px] shrink-0 rounded-full bg-primary" />
            <span>{changed.length === 1 ? "Unsaved change: " + changed[0] : "Unsaved changes" + (changed.length ? ": " + changed.join(", ") : "")}</span>
            <span className="text-[12.5px] text-muted-foreground max-md:hidden">· applies to sessions that start after you save</span>
          </FooterStatus>
          <div className="ml-auto flex gap-2 max-sm:ml-0 max-sm:grid max-sm:w-full max-sm:grid-cols-2">
            <Button type="button" variant="outline" size="sm" className="max-sm:h-10" disabled={pending} onClick={discard}>Discard</Button>
            <Button type="submit" form={id + "-form"} size="sm" className="max-sm:h-10" disabled={pending}><Check data-icon="inline-start" />{pending ? "Saving…" : "Save project"}</Button>
          </div>
        </> : <FooterStatus state={state} />}
      </div>
    )}
  </>;
}

const installMethods = [
  { value: "script", label: <span>Script<span className="@max-lg:hidden"> tag</span></span>, icon: <CodeXml /> },
  { value: "npm", label: "npm", icon: <Package /> },
  { value: "react", label: <span>React<span className="@max-lg:hidden"> / Next.js</span></span>, icon: <Code /> },
];

const installHelp: Record<string, React.ReactNode> = {
  script: <>Paste this tag into the <code>&lt;head&gt;</code> of every page on your allowed websites. Sessions show up within a minute.</>,
  npm: <>Install the package and call <code>init</code> once when your app starts. It is safe during server rendering.</>,
  react: <>Install the package and render <code>&lt;WebRerun&gt;</code> once in your root layout. It renders nothing.</>,
};

/**
 * Install code. Until the project has sessions (or when the count is unknown) it opens first with the key under the
 * snippets; after that it folds to one line with the key and a "Show install code" disclosure.
 */
function InstallCard({ id, ingest, projectKey, sessions }: { id: string; ingest: string; projectKey: string; sessions?: number }) {
  const fresh = !sessions;
  const [open, setOpen] = useState(fresh);
  const [method, setMethod] = useState("script");
  return (
    <Section className="@container">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3 px-6 py-5 max-sm:px-4">
        {/* The title keeps 240px; when the row is short the key and button wrap below it instead of squeezing it. */}
        <div className="flex min-w-[min(100%,240px)] flex-1 items-center gap-2.5">
          <CodeXml className={cn("size-5 shrink-0", fresh ? "text-primary" : "text-muted-foreground")} />
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold tracking-[-0.01em]">Install the recorder</h2>
            <p className="text-[13px] text-muted-foreground">
              {sessions === 0 ? "No sessions recorded yet. This folds away after the first one arrives." : "Script tag, npm or React / Next.js"}
            </p>
          </div>
        </div>
        {(!fresh || !open) && (
          <span className="inline-flex h-8 max-w-full min-w-0 items-center gap-2 rounded-control bg-surface-box pr-1 pl-3 text-xs text-muted-foreground max-sm:order-last max-sm:h-11 max-sm:basis-full max-sm:pl-3.5">
            <span className="whitespace-nowrap">Project key</span><span className="min-w-0 flex-1 truncate font-mono text-foreground">{projectKey}</span>
            <CopyButton text={projectKey} label="Copy project key" variant="ghost" className="h-6 px-2 text-xs max-sm:h-8" />
          </span>
        )}
        <Button type="button" variant={open ? "ghost" : "outline"} size="sm" className="max-sm:size-9 max-sm:shrink-0 max-sm:p-0!" aria-expanded={open} aria-controls={id + "-install"} onClick={() => setOpen(!open)}>
          <span className="max-sm:sr-only">{open ? "Hide install code" : "Show install code"}</span>
          {open ? <ChevronUp data-icon="inline-end" className="max-sm:m-0" /> : <ChevronDown data-icon="inline-end" className="max-sm:m-0" />}
        </Button>
      </div>
      {open && (
        <div id={id + "-install"} className="grid min-w-0 gap-3 px-6 pt-1 pb-5 max-sm:px-4">
          <Segmented name={id + "-install-method"} label="Install method" value={method} onValueChange={setMethod} options={installMethods} stack={false} />
          <p className={cn(hint, "text-[13px]")}>{installHelp[method]}</p>
          {method === "script" ? <>
            <CodeBlock icon={<CodeXml />} title="Recorder snippet" code={recorderSnippet(ingest, projectKey)} />
            <CodeBlock icon={<User />} title="Identify snippet" note="optional, after sign-in" code={identifySnippet} />
          </> : <>
            <CodeBlock icon={<SquareTerminal />} title="Install" code={npmInstall} />
            {method === "npm"
              ? <CodeBlock icon={<FileCode />} title="Start recording" note="Vue, Nuxt, Svelte, TanStack Start" code={npmSnippet(ingest, projectKey)} />
              : <CodeBlock icon={<Code />} title="app/layout.tsx" note="Next.js, React" code={reactSnippet(ingest, projectKey)} />}
          </>}
          {fresh && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1">
              <label htmlFor={id + "-key"} className="w-[92px] text-[13px] font-medium max-sm:w-full">Project key</label>
              <IconInput id={id + "-key"} icon={<Key />} className="min-w-0 flex-1 sm:min-w-56" inputClassName="font-mono text-[13px] tracking-[0.02em]" readOnly value={projectKey} />
              <CopyButton text={projectKey} label="Copy project key" className="h-10 px-4" />
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

/**
 * A list edited one entry at a time. The box is its own form field (`draft`), checked as you type; Enter adds what it
 * holds to the list, and text still in it when the form is saved is saved too.
 */
function useDraftList(form: ProjectForm, list: "origins" | "path_prefixes", draft: "origin" | "path") {
  const items = form.watch(list);
  const add = async () => {
    const text = form.getValues(draft);
    // Touched, so a shown error clears as soon as the text is fixed.
    form.setValue(draft, text, { shouldTouch: true });
    if (!(await form.trigger(draft))) return false;
    form.setValue(list, [...new Set([...form.getValues(list), ...words(text)])], { shouldDirty: true });
    form.setValue(draft, "", { shouldDirty: true });
    return true;
  };
  const remove = (item: string) => form.setValue(list, items.filter((value) => value !== item), { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
  return { items, add, remove };
}

function OriginsField({ id, form }: { id: string; form: ProjectForm }) {
  const list = useDraftList(form, "origins", "origin");
  const error = form.formState.errors.origin;
  return <>
    {list.items.length > 0 && (
      <ul className="overflow-hidden rounded-menu shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)]">
        {list.items.map((origin) => {
          const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(origin);
          return (
            <li key={origin} className="flex h-[42px] items-center gap-2.5 border-t border-foreground/6 pr-1.5 pl-3.5 transition-colors first:border-t-0 hover:bg-surface-box">
              {local ? <Laptop className="size-[18px] shrink-0 text-muted-foreground" /> : <Globe className="size-[18px] shrink-0 text-muted-foreground" />}
              <span className="min-w-0 truncate font-mono text-[13px]">{origin}</span>
              {local && <Badge variant="secondary" className="ml-1 shrink-0">local</Badge>}
              <Button type="button" variant="ghost" size="icon-sm" className="ml-auto shrink-0" aria-label={"Remove " + origin} onClick={() => list.remove(origin)}><X /></Button>
            </li>
          );
        })}
      </ul>
    )}
    <div>
      <div className="flex gap-2">
        <IconInput id={id} icon={<Link />} className="min-w-0 flex-1" inputClassName="font-mono text-[13px]" placeholder="https://app.example.com"
          {...invalid(id, error)} {...form.register("origin")}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void list.add(); } }} />
        <Button type="button" variant="outline" className="shrink-0" onClick={() => void list.add()}><Plus data-icon="inline-start" />Add<span className="max-sm:sr-only"> website</span></Button>
      </div>
      <FieldMessage id={id} error={error} />
    </div>
  </>;
}

function PathsField({ id, form }: { id: string; form: ProjectForm }) {
  const list = useDraftList(form, "path_prefixes", "path");
  const [adding, setAdding] = useState(false);
  const error = form.formState.errors.path;
  const draft = form.register("path");
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        {list.items.map((path) => (
          <span key={path} className="inline-flex h-8 items-center overflow-hidden rounded-control bg-(--quiet-bg) text-[13px] shadow-(--quiet-ring) transition-shadow hover:shadow-(--quiet-hover)">
            <span className="pr-1 pl-3 font-mono font-medium">{path}</span>
            <button type="button" aria-label={"Remove " + path} onClick={() => list.remove(path)}
              className="grid h-full place-items-center pr-2.5 pl-1 text-muted-foreground hover:text-destructive"><X className="size-4" /></button>
          </span>
        ))}
        {adding || error ? (
          <input autoFocus aria-label="Page path" placeholder="/checkout" {...invalid(id, error)} {...draft}
            className={cn("h-8 w-40 rounded-control px-3 font-mono text-[13px] outline-none placeholder:text-muted-foreground", fieldSurface)}
            onBlur={(event) => {
              void draft.onBlur(event);
              // A valid path is added when the box is left; a wrong one stays open with its error.
              void list.add().then((added) => { if (added) setAdding(false); });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") { event.preventDefault(); void list.add(); }
              if (event.key === "Escape") { form.setValue("path", "", { shouldValidate: true }); setAdding(false); }
            }} />
        ) : (
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}><Plus data-icon="inline-start" />Add path</Button>
        )}
      </div>
      <FieldMessage id={id} error={error} />
    </div>
  );
}

function RateField({ id, form }: { id: string; form: ProjectForm }) {
  const rate = form.watch("sample_rate");
  const percent = Math.min(100, Math.max(0, rate || 0));
  const error = form.formState.errors.sample_rate;
  return (
    <div>
      <div className="flex items-center gap-[18px]">
        <div className="flex-1">
          <input id={id} type="range" min={0} max={100} step={1} value={percent}
            onChange={(event) => form.setValue("sample_rate", Number(event.target.value), { shouldDirty: true, shouldValidate: true })}
            style={{ "--v": percent + "%" } as React.CSSProperties}
            className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[linear-gradient(to_right,var(--primary)_var(--v),color-mix(in_srgb,var(--foreground)_12%,transparent)_var(--v))] outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-moz-range-thumb]:size-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:shadow-[0_0_0_1px_rgb(0_0_0/0.14),0_1px_3px_rgb(0_0_0/0.3),0_0_0_5px_color-mix(in_srgb,var(--primary)_12%,transparent)] [&::-webkit-slider-thumb]:size-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_0_0_1px_rgb(0_0_0/0.14),0_1px_3px_rgb(0_0_0/0.3),0_0_0_5px_color-mix(in_srgb,var(--primary)_12%,transparent)]" />
        </div>
        <label className={cn("flex h-10 w-24 items-center justify-end gap-1 rounded-control px-3.5 font-mono text-sm font-medium", fieldSurface)}>
          <input type="number" step="any" aria-label="Record rate (%)" {...invalid(id, error)} {...form.register("sample_rate", { valueAsNumber: true })}
            className={cn("w-full min-w-0 bg-transparent text-right outline-none", noSpinner)} />
          <span className="text-muted-foreground">%</span>
        </label>
      </div>
      <FieldMessage id={id} error={error} />
    </div>
  );
}

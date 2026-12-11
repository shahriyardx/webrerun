import { useId, useState } from "react";
import { Controller, useForm, type UseFormReturn } from "react-hook-form";
import {
  ArrowLeftRight, Braces, Check, CircleAlert, CircleDot, Code, CodeXml, FileCode, Globe, IdCard,
  Info, Key, Laptop, Link, Package, Plus, RectangleEllipsis, ShieldCheck, SquareTerminal, Trash2, User, X,
} from "lucide-react";
import { cn } from "cn";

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
  CodeBlock, CopyButton, FooterStatus, IconInput, Row, Section, SectionFooter, Segmented, Toggle,
  fieldLabel, fieldSurface, hint, noSpinner,
} from "./parts";
import { SourceMapCard } from "./source-maps";

export type ProjectStats = Record<string, { sessions: number; bytes: number }>;

export function ProjectsPanel({ projects, owner, stats, ingest, children }: {
  projects: Project[]; owner: boolean; stats?: ProjectStats; ingest: string; children?: React.ReactNode;
}) {
  // A project id, "new", or "name:<name>" right after creating one (the action does not return the id).
  const [selected, setSelected] = useState(projects.length ? projects[0].id : "new");
  const current = selected === "new" && owner ? undefined : projects.findLast((p) => p.id === selected || "name:" + p.name === selected) ?? projects[0];
  const creating = owner && !current;

  return (
    <div id="projects" className="grid min-w-0 content-start gap-[18px]">
      {/* Page header: title left; the project picker and the main action right. */}
      <div className="mt-2 flex flex-wrap items-center gap-2.5">
        <h1 className="text-2xl leading-[1.1] font-semibold tracking-[-0.02em]">Projects</h1>
        <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
          {projects.length > 0 && <Select aria-label="Project" className="h-8 w-60 max-w-full px-3.5 text-[13.5px]" value={current?.id ?? ""} placeholder="New project"
            options={projects.map((project) => ({ value: project.id, label: project.name }))} onValueChange={setSelected} />}
          {owner && projects.length > 0 && <Button size="sm" onClick={() => setSelected("new")}><Plus data-icon="inline-start" />New project</Button>}
        </div>
      </div>
      {!projects.length && !owner && <p className="text-[13px] text-muted-foreground">No projects assigned.</p>}
      {creating && <ProjectEditor key="new" onCreated={(name) => setSelected("name:" + name)} />}
      {current && <>
        <ProjectEditor key={current.id} project={current} owner={owner} ingest={ingest}
          recorded={stats ? stats[current.id] ?? { sessions: 0, bytes: 0 } : undefined} />
        <SourceMapCard key={"maps-" + current.id} project={current} />
      </>}
      {children}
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

function ProjectEditor({ project, owner, ingest, recorded, onCreated }: {
  project?: Project; owner?: boolean; ingest?: string; recorded?: { sessions: number; bytes: number }; onCreated?: (name: string) => void;
}) {
  const id = useId();
  const [state, setState] = useState<FormState>({});
  const form = useZodForm(projectSchema, projectFields(project));
  const { control, formState: { errors, isDirty, isSubmitting: pending } } = form;
  const submit = form.handleSubmit(async (values) => {
    const next = await saveProject(project?.id ?? "", values);
    // The server names the origin it rejects; that belongs under the websites box.
    if (next.error?.startsWith("invalid origin")) form.setError("origin", { message: next.error }, { shouldFocus: true });
    else setState(next);
    if (next.error) return;
    form.reset(projectFields(values));
    if (!project) onCreated?.(values.name);
  });
  const toggle = (name: "require_identity" | "require_consent" | "backend_session_header" | "mask_inputs" | "network_bodies", props: {
    icon: React.ReactNode; title: string; description: React.ReactNode;
  }) => <Controller control={control} name={name} render={({ field }) => <Toggle {...props} checked={field.value} onCheckedChange={field.onChange} />} />;

  return (
    <Section>
      <div className="flex flex-wrap items-center gap-3.5 px-6 py-5">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-[-0.015em]">{project?.name ?? "New project"}</h2>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-[12.5px] text-muted-foreground">
            {project ? <>
              <span>Project ID</span><span className="font-mono text-foreground">{project.id}</span>
              {recorded && <><span>·</span><span>{recorded.sessions.toLocaleString("en")} sessions · {formatBytes(recorded.bytes)}</span></>}
            </> : <span>Its recorder snippet appears here once it is created.</span>}
          </div>
        </div>
        {owner && project && <div className="ml-auto"><RemoveProjectButton id={project.id} /></div>}
      </div>

      <form onSubmit={submit} noValidate>
        {project?.key && ingest && <InstallRow id={id} ingest={ingest} projectKey={project.key} />}

        <Row title="Project name" htmlFor={id + "-name"} description="Shown in the project switcher and on every session.">
          <div className="max-w-[420px]">
            <IconInput id={id + "-name"} placeholder="Customer portal" {...invalid(id + "-name", errors.name)} {...form.register("name")} />
            <FieldMessage id={id + "-name"} error={errors.name} />
          </div>
        </Row>
        <Row title="Allowed websites" htmlFor={id + "-origins"} description="The recorder only runs on these origins. Include the scheme, and the port if there is one.">
          <OriginsField id={id + "-origins"} form={form} />
        </Row>
        <Row title="Record rate" htmlFor={id + "-rate"} description="Share of eligible visits that get recorded. Lower it to save storage on busy sites.">
          <RateField id={id + "-rate"} form={form} />
        </Row>
        <Row title="Recording rules" description="Decide when a visit is eligible and when it is uploaded." className="gap-4">
          <div>
            <span className={fieldLabel}>Capture mode</span>
            <Controller control={control} name="recording_mode" render={({ field }) => (
              <Segmented name={id + "-recording-mode"} label="Capture mode" value={field.value} onValueChange={field.onChange} options={[
                { value: "all", label: "Record eligible sessions", icon: <CircleDot /> },
                { value: "on_error", label: "Upload when an error occurs", icon: <CircleAlert /> },
              ]} />
            )} />
          </div>
          <PathsField id={id + "-path"} form={form} />
          <div className="-mx-3 -my-2 grid gap-0.5">
            {toggle("require_identity", { icon: <IdCard />, title: "Require an identified user",
              description: <>Only record after <code>webrerun.identify()</code> is called.</> })}
            {toggle("require_consent", { icon: <ShieldCheck />, title: "Require recording consent",
              description: "Wait for your site to signal the visitor agreed to be recorded." })}
            {toggle("backend_session_header", { icon: <ArrowLeftRight />, title: "Send a session ID header to the site’s backend",
              description: "Lets your server logs link back to the replay." })}
          </div>
        </Row>
        <Row title="Privacy" description="What leaves the visitor’s browser. Applies to new recordings.">
          <div className="-mx-3 -my-2 grid gap-0.5">
            {toggle("mask_inputs", { icon: <RectangleEllipsis />, title: "Mask input values",
              description: "Typed text is replaced with ••• before it is sent." })}
            {toggle("network_bodies", { icon: <Braces />, title: "Save text request and response bodies",
              description: "Shows payloads in the Network tab. May include personal data." })}
          </div>
        </Row>

        <SectionFooter actions={<>
          <Button type="button" variant="outline" size="sm" disabled={!isDirty || pending} onClick={() => form.reset()}>Discard</Button>
          <Button type="submit" size="sm" disabled={pending}><Check data-icon="inline-start" />{pending ? "Saving…" : project ? "Save project" : "Create project"}</Button>
        </>}>
          <FooterStatus state={state}><Info />Changes apply to sessions that start after you save.</FooterStatus>
        </SectionFooter>
      </form>
    </Section>
  );
}

const installMethods = [
  { value: "script", label: "Script tag", icon: <CodeXml /> },
  { value: "npm", label: "npm", icon: <Package /> },
  { value: "react", label: "React / Next.js", icon: <Code /> },
];

const installHelp: Record<string, React.ReactNode> = {
  script: <>Paste this tag into the <code>&lt;head&gt;</code> of every page on your allowed websites. Sessions show up within a minute.</>,
  npm: <>Install the package and call <code>init</code> once when your app starts. It is safe during server rendering.</>,
  react: <>Install the package and render <code>&lt;WebRerun&gt;</code> once in your root layout. It renders nothing.</>,
};

function InstallRow({ id, ingest, projectKey }: { id: string; ingest: string; projectKey: string }) {
  const [method, setMethod] = useState("script");
  return (
    <Row icon={<CodeXml className="text-primary" />} title="Install the recorder" description={installHelp[method]}>
      <Segmented name={id + "-install"} label="Install method" value={method} onValueChange={setMethod} options={installMethods} />
      {method === "script" ? <>
        <CodeBlock icon={<CodeXml />} title="Recorder snippet" code={recorderSnippet(ingest, projectKey)} />
        <CodeBlock icon={<User />} title="Identify snippet" note="optional, after sign-in" code={identifySnippet} />
      </> : <>
        <CodeBlock icon={<SquareTerminal />} title="Install" code={npmInstall} />
        {method === "npm"
          ? <CodeBlock icon={<FileCode />} title="Start recording" note="Vue, Nuxt, Svelte, TanStack Start" code={npmSnippet(ingest, projectKey)} />
          : <CodeBlock icon={<Code />} title="app/layout.tsx" note="Next.js, React" code={reactSnippet(ingest, projectKey)} />}
      </>}
      <div>
        <label htmlFor={id + "-key"} className={fieldLabel}>Project key</label>
        <div className="flex items-center gap-2.5">
          <IconInput id={id + "-key"} icon={<Key />} className="flex-1" inputClassName="font-mono text-[13px] tracking-[0.02em]" readOnly value={projectKey} />
          <CopyButton text={projectKey} label="Copy project key" className="h-10 px-4" />
        </div>
      </div>
    </Row>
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
      <ul className="overflow-hidden rounded-xl shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)]">
        {list.items.map((origin) => {
          const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(origin);
          return (
            <li key={origin} className="flex h-[46px] items-center gap-2.5 border-t border-foreground/6 pr-1.5 pl-3.5 transition-colors first:border-t-0 hover:bg-surface-box">
              {local ? <Laptop className="size-[18px] shrink-0 text-muted-foreground" /> : <Globe className="size-[18px] shrink-0 text-muted-foreground" />}
              <span className="truncate font-mono text-[13px]">{origin}</span>
              {local && <Badge variant="secondary" className="ml-1">local</Badge>}
              <Button type="button" variant="ghost" size="icon-sm" className="ml-auto" aria-label={"Remove " + origin} onClick={() => list.remove(origin)}><X /></Button>
            </li>
          );
        })}
      </ul>
    )}
    <div>
      <div className="flex gap-2">
        <IconInput id={id} icon={<Link />} className="flex-1" inputClassName="font-mono text-[13px]" placeholder="https://app.example.com"
          {...invalid(id, error)} {...form.register("origin")}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void list.add(); } }} />
        <Button type="button" variant="tonal" onClick={() => void list.add()}><Plus data-icon="inline-start" />Add website</Button>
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
      <span className={fieldLabel}>Page paths</span>
      <div className="flex flex-wrap items-center gap-2">
        {list.items.map((path) => (
          <span key={path} className="inline-flex h-8 items-center overflow-hidden rounded-full bg-(--quiet-bg) text-[13px] shadow-(--quiet-ring) transition-shadow hover:shadow-(--quiet-hover)">
            <span className="pr-1 pl-3 font-mono font-medium">{path}</span>
            <button type="button" aria-label={"Remove " + path} onClick={() => list.remove(path)}
              className="grid h-full place-items-center pr-2.5 pl-1 text-muted-foreground hover:text-destructive"><X className="size-4" /></button>
          </span>
        ))}
        {adding || error ? (
          <input autoFocus aria-label="Page path" placeholder="/checkout" {...invalid(id, error)} {...draft}
            className={cn("h-8 w-40 rounded-full px-3 font-mono text-[13px] outline-none placeholder:text-muted-foreground", fieldSurface)}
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
      <p className={cn(hint, "mt-2")}>Each path includes its subpaths. Leave empty to record every allowed page.</p>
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
          <div className="mt-2.5 flex justify-between font-mono text-[11px] text-muted-foreground">
            <span>0%</span><span>25%</span><span>50%</span><span>75%</span><span>100%</span>
          </div>
        </div>
        <label className={cn("flex h-10 w-24 items-center justify-end gap-1 rounded-full px-3.5 font-mono text-sm font-medium", fieldSurface)}>
          <input type="number" step="any" aria-label="Record rate (%)" {...invalid(id, error)} {...form.register("sample_rate", { valueAsNumber: true })}
            className={cn("w-full min-w-0 bg-transparent text-right outline-none", noSpinner)} />
          <span className="text-muted-foreground">%</span>
        </label>
      </div>
      <FieldMessage id={id} error={error} />
    </div>
  );
}

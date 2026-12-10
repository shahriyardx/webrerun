"use client";

import { useActionState, useId, useState } from "react";
import {
  ArrowLeftRight, Braces, Check, ChevronRight, CircleAlert, CircleCheck, CircleDot, CircleMinus, CodeXml, Globe, IdCard,
  Info, Key, Laptop, Link, Plus, RectangleEllipsis, Search, ShieldCheck, Trash2, User, X,
} from "lucide-react";
import { cn } from "cn";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconTile } from "@/components/ui/icon-tile";
import { formatBytes } from "@/lib/format";
import type { Project } from "@/lib/models";
import { deleteProject, saveProject, type FormState } from "./actions";
import { formText, identifySnippet, recorderSnippet } from "./form-data";
import {
  CodeBlock, CopyButton, FooterStatus, IconInput, ProjectTile, Row, Section, SectionFooter, SectionHeader, Segmented, Toggle,
  fieldLabel, fieldSurface, hint, noSpinner,
} from "./parts";
import { SourceMapCard } from "./source-maps";

export type ProjectStats = Record<string, { sessions: number; bytes: number }>;

const table =
  "w-full border-collapse text-sm [&_th]:border-b [&_th]:border-foreground/9 [&_th]:px-3.5 [&_th]:py-3 [&_th]:text-left [&_th]:text-[12.5px] [&_th]:font-medium [&_th]:whitespace-nowrap [&_th]:text-muted-foreground [&_td]:border-b [&_td]:border-foreground/6 [&_td]:px-3.5 [&_td]:py-3 [&_th:first-child]:pl-6 [&_td:first-child]:pl-6 [&_th:last-child]:pr-[18px] [&_td:last-child]:pr-[18px] [&_tbody_tr:last-child_td]:border-b-0";

function Flag({ on }: { on: boolean }) {
  return on
    ? <span className="inline-flex items-center gap-1.5 text-[13px]"><CircleCheck className="size-[18px] text-success" />On</span>
    : <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground"><CircleMinus className="size-[18px]" />Off</span>;
}

export function ProjectsPanel({ projects, owner, stats, ingest }: {
  projects: Project[]; owner: boolean; stats?: ProjectStats; ingest: string;
}) {
  // A project id, "new", or "name:<name>" right after creating one (the action does not return the id).
  const [selected, setSelected] = useState(projects.length ? projects[0].id : "new");
  const [query, setQuery] = useState("");
  const current = selected === "new" && owner ? undefined : projects.findLast((p) => p.id === selected || "name:" + p.name === selected) ?? projects[0];
  const creating = owner && !current;
  const needle = query.trim().toLowerCase();
  const shown = projects.filter((p) => !needle || p.name.toLowerCase().includes(needle) || p.id.includes(needle));

  return (
    <div id="projects" className="grid scroll-mt-20 gap-[18px]">
      <Section>
        <SectionHeader title="Projects" description="Each project has its own recorder key and allowed websites.">
          {projects.length > 1 && <IconInput icon={<Search />} type="search" className="h-9 w-60" placeholder="Find a project" aria-label="Find a project"
            value={query} onChange={(event) => setQuery(event.target.value)} />}
          {owner && <Button size="sm" onClick={() => setSelected("new")}><Plus data-icon="inline-start" />New project</Button>}
        </SectionHeader>
        {projects.length ? (
          <div className="overflow-x-auto">
            <table className={table}>
              <thead><tr>
                <th>Project</th><th>Allowed websites</th><th>Record rate</th><th>Capture</th><th>Mask inputs</th><th>Network bodies</th>
                {stats && <th>Recorded</th>}<th><span className="sr-only">Open</span></th>
              </tr></thead>
              <tbody>
                {shown.map((project) => {
                  const active = project.id === current?.id;
                  const recorded = stats?.[project.id];
                  return (
                    <tr key={project.id} aria-selected={active} onClick={() => setSelected(project.id)}
                      className={cn("cursor-pointer transition-colors hover:bg-surface-box", active && "bg-primary/7 hover:bg-primary/7 [&>td:first-child]:shadow-[inset_3px_0_0_var(--primary)]")}>
                      <td>
                        <div className="flex items-center gap-3">
                          <ProjectTile project={project} />
                          <div className="min-w-0">
                            <button type="button" className="block text-left font-semibold outline-none focus-visible:underline">{project.name}</button>
                            <small className="font-mono text-xs text-muted-foreground">{project.id}</small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="grid gap-0.5 font-mono text-[12.5px]">
                          <span>{project.origins[0]}</span>
                          {project.origins.length > 1 && <span className="font-sans text-muted-foreground">+{project.origins.length - 1} more</span>}
                        </div>
                      </td>
                      <td>
                        <div className="grid min-w-[90px] gap-1.5">
                          <b className="font-medium tabular-nums">{project.sample_rate}%</b>
                          <div className="h-1 overflow-hidden rounded-full bg-surface-high"><div className="h-full rounded-full bg-primary" style={{ width: project.sample_rate + "%" }} /></div>
                        </div>
                      </td>
                      <td>
                        {project.recording_mode === "on_error"
                          ? <Badge variant="destructive"><CircleAlert />On error only</Badge>
                          : <Badge variant="secondary"><CircleDot />Eligible sessions</Badge>}
                      </td>
                      <td><Flag on={project.mask_inputs} /></td>
                      <td><Flag on={project.network_bodies} /></td>
                      {stats && <td>
                        <b className="block font-medium tabular-nums">{(recorded?.sessions ?? 0).toLocaleString("en")}</b>
                        <small className="text-[12.5px] text-muted-foreground">{formatBytes(recorded?.bytes ?? 0)}</small>
                      </td>}
                      <td><ChevronRight className={cn("size-5", active ? "text-primary" : "text-muted-foreground")} /></td>
                    </tr>
                  );
                })}
                {!shown.length && <tr><td colSpan={9} className="text-muted-foreground">No projects match “{query.trim()}”.</td></tr>}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="border-t border-foreground/7 px-6 py-5 text-sm text-muted-foreground">
            {owner ? "No projects yet. Create one to get its recorder snippet." : "No projects assigned."}
          </p>
        )}
      </Section>

      {creating && <ProjectEditor key="new" onCreated={(name) => setSelected("name:" + name)} />}
      {current && <>
        <ProjectEditor key={current.id} project={current} owner={owner} ingest={ingest}
          recorded={stats ? stats[current.id] ?? { sessions: 0, bytes: 0 } : undefined} />
        <SourceMapCard key={"maps-" + current.id} project={current} />
      </>}
    </div>
  );
}

const DANGER =
  "bg-(--quiet-bg) text-destructive shadow-[0_0_0_1px_color-mix(in_srgb,var(--destructive)_30%,transparent)] hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/15";

function RemoveProjectButton({ id }: { id: string }) {
  const [state, action, pending] = useActionState(async () => deleteProject(id), {});
  return (
    <form action={action} className="grid justify-items-end gap-1.5" onSubmit={(event) => {
      if (!window.confirm("Remove this project?")) event.preventDefault();
    }}>
      <Button type="submit" variant="ghost" size="sm" className={DANGER} disabled={pending}>
        <Trash2 data-icon="inline-start" className="text-destructive" />{pending ? "Removing…" : "Remove project"}
      </Button>
      {state.error && <p role="alert" className="text-[13px] text-destructive">{state.error}</p>}
    </form>
  );
}

function ProjectEditor({ project, owner, ingest, recorded, onCreated }: {
  project?: Project; owner?: boolean; ingest?: string; recorded?: { sessions: number; bytes: number }; onCreated?: (name: string) => void;
}) {
  const id = useId();
  const [version, setVersion] = useState(0);
  const [state, action, pending] = useActionState(async (previous: FormState, form: FormData) => {
    const next = await saveProject(project?.id ?? "", previous, form);
    if (!project && !next.error) onCreated?.(formText(form, "name"));
    return next;
  }, {});

  return (
    <Section>
      <div className="flex flex-wrap items-center gap-3.5 px-6 py-5">
        {project ? <ProjectTile project={project} size="md" /> : (
          <IconTile size="md" className="rounded-[12px] bg-primary/12 text-primary shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--primary)_35%,transparent)] ring-0"><Plus /></IconTile>
        )}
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

      <form action={action}>
        {project?.key && ingest && (
          <Row icon={<CodeXml className="text-primary" />} title="Install the recorder"
            description={<>Paste this tag into the <code>&lt;head&gt;</code> of every page on your allowed websites. Sessions show up within a minute.</>}>
            <CodeBlock icon={<CodeXml />} title="Recorder snippet" code={recorderSnippet(ingest, project.key)} />
            <CodeBlock icon={<User />} title="Identify snippet" note="optional, after sign-in" code={identifySnippet} />
            <div>
              <label htmlFor={id + "-key"} className={fieldLabel}>Project key</label>
              <div className="flex items-center gap-2.5">
                <IconInput id={id + "-key"} icon={<Key />} className="flex-1" inputClassName="font-mono text-[13px] tracking-[0.02em]" readOnly value={project.key} />
                <CopyButton text={project.key} label="Copy project key" className="h-10 px-4" />
              </div>
            </div>
          </Row>
        )}

        <div key={JSON.stringify(project) + version}>
          <Row title="Project name" htmlFor={id + "-name"} description="Shown in the project switcher and on every session.">
            <IconInput id={id + "-name"} name="name" required maxLength={128} defaultValue={project?.name} placeholder="Customer portal" className="max-w-[420px]" />
          </Row>
          <Row title="Allowed websites" htmlFor={id + "-origins"} description="The recorder only runs on these origins. Include the scheme, and the port if there is one.">
            <OriginsField id={id + "-origins"} initial={project?.origins ?? []} />
          </Row>
          <Row title="Record rate" htmlFor={id + "-rate"} description="Share of eligible visits that get recorded. Lower it to save storage on busy sites.">
            <RateField id={id + "-rate"} initial={project?.sample_rate ?? 100} />
          </Row>
          <Row title="Recording rules" description="Decide when a visit is eligible and when it is uploaded." className="gap-4">
            <div>
              <span className={fieldLabel}>Capture mode</span>
              <Segmented name="recording_mode" label="Capture mode" defaultValue={project?.recording_mode ?? "all"} options={[
                { value: "all", label: "Record eligible sessions", icon: <CircleDot /> },
                { value: "on_error", label: "Upload when an error occurs", icon: <CircleAlert /> },
              ]} />
            </div>
            <PathsField initial={project?.path_prefixes ?? []} />
            <div className="-mx-3 -my-2 grid gap-0.5">
              <Toggle name="require_identity" icon={<IdCard />} title="Require an identified user" defaultChecked={project?.require_identity}
                description={<>Only record after <code>webrerun.identify()</code> is called.</>} />
              <Toggle name="require_consent" icon={<ShieldCheck />} title="Require recording consent" defaultChecked={project?.require_consent}
                description="Wait for your site to signal the visitor agreed to be recorded." />
              <Toggle name="backend_session_header" icon={<ArrowLeftRight />} title="Send a session ID header to the site’s backend" defaultChecked={project?.backend_session_header}
                description="Lets your server logs link back to the replay." />
            </div>
          </Row>
          <Row title="Privacy" description="What leaves the visitor’s browser. Applies to new recordings.">
            <div className="-mx-3 -my-2 grid gap-0.5">
              <Toggle name="mask_inputs" icon={<RectangleEllipsis />} title="Mask input values" defaultChecked={project?.mask_inputs ?? true}
                description="Typed text is replaced with ••• before it is sent." />
              <Toggle name="network_bodies" icon={<Braces />} title="Save text request and response bodies" defaultChecked={project?.network_bodies ?? false}
                description="Shows payloads in the Network tab. May include personal data." />
            </div>
          </Row>
        </div>

        <SectionFooter actions={<>
          <Button type="button" variant="outline" size="sm" onClick={() => setVersion((n) => n + 1)}>Discard</Button>
          <Button type="submit" size="sm" disabled={pending}><Check data-icon="inline-start" />{pending ? "Saving…" : project ? "Save project" : "Create project"}</Button>
        </>}>
          <FooterStatus state={state}><Info />Changes apply to sessions that start after you save.</FooterStatus>
        </SectionFooter>
      </form>
    </Section>
  );
}

/** A list edited one entry at a time; text still in the box is saved too. */
function useDraftList(initial: string[]) {
  const [items, setItems] = useState(initial);
  const [draft, setDraft] = useState("");
  const add = () => {
    setItems([...new Set([...items, ...draft.split(/[\s,]+/).filter(Boolean)])]);
    setDraft("");
  };
  const remove = (item: string) => setItems(items.filter((value) => value !== item));
  return { items, draft, setDraft, add, remove, value: [...items, draft.trim()].filter(Boolean).join("\n") };
}

function OriginsField({ id, initial }: { id: string; initial: string[] }) {
  const list = useDraftList(initial);
  return <>
    <input type="hidden" name="origins" value={list.value} />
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
    <div className="flex gap-2">
      <IconInput id={id} icon={<Link />} className="flex-1" inputClassName="font-mono text-[13px]" placeholder="https://app.example.com"
        value={list.draft} onChange={(event) => list.setDraft(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); list.add(); } }} />
      <Button type="button" variant="tonal" onClick={list.add}><Plus data-icon="inline-start" />Add website</Button>
    </div>
  </>;
}

function PathsField({ initial }: { initial: string[] }) {
  const list = useDraftList(initial);
  const [adding, setAdding] = useState(false);
  return (
    <div>
      <span className={fieldLabel}>Page paths</span>
      <input type="hidden" name="path_prefixes" value={list.value} />
      <div className="flex flex-wrap items-center gap-2">
        {list.items.map((path) => (
          <span key={path} className="inline-flex h-8 items-center overflow-hidden rounded-full bg-(--quiet-bg) text-[13px] shadow-(--quiet-ring) transition-shadow hover:shadow-(--quiet-hover)">
            <span className="pr-1 pl-3 font-mono font-medium">{path}</span>
            <button type="button" aria-label={"Remove " + path} onClick={() => list.remove(path)}
              className="grid h-full place-items-center pr-2.5 pl-1 text-muted-foreground hover:text-destructive"><X className="size-4" /></button>
          </span>
        ))}
        {adding ? (
          <input autoFocus aria-label="Page path" placeholder="/checkout" value={list.draft}
            className={cn("h-8 w-40 rounded-full px-3 font-mono text-[13px] outline-none placeholder:text-muted-foreground", fieldSurface)}
            onChange={(event) => list.setDraft(event.target.value)}
            onBlur={() => { list.add(); setAdding(false); }}
            onKeyDown={(event) => {
              if (event.key === "Enter") { event.preventDefault(); list.add(); }
              if (event.key === "Escape") { list.setDraft(""); setAdding(false); }
            }} />
        ) : (
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}><Plus data-icon="inline-start" />Add path</Button>
        )}
      </div>
      <p className={cn(hint, "mt-2")}>Each path includes its subpaths. Leave empty to record every allowed page.</p>
    </div>
  );
}

function RateField({ id, initial }: { id: string; initial: number }) {
  const [rate, setRate] = useState(String(initial));
  const percent = Math.min(100, Math.max(0, Number(rate) || 0));
  return (
    <div className="flex items-center gap-[18px]">
      <div className="flex-1">
        <input id={id} type="range" min={0} max={100} step={1} value={percent} onChange={(event) => setRate(event.target.value)}
          style={{ "--v": percent + "%" } as React.CSSProperties}
          className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[linear-gradient(to_right,var(--primary)_var(--v),color-mix(in_srgb,var(--foreground)_12%,transparent)_var(--v))] outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-moz-range-thumb]:size-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:shadow-[0_0_0_1px_rgb(0_0_0/0.14),0_1px_3px_rgb(0_0_0/0.3),0_0_0_5px_color-mix(in_srgb,var(--primary)_12%,transparent)] [&::-webkit-slider-thumb]:size-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_0_0_1px_rgb(0_0_0/0.14),0_1px_3px_rgb(0_0_0/0.3),0_0_0_5px_color-mix(in_srgb,var(--primary)_12%,transparent)]" />
        <div className="mt-2.5 flex justify-between font-mono text-[11px] text-muted-foreground">
          <span>0%</span><span>25%</span><span>50%</span><span>75%</span><span>100%</span>
        </div>
      </div>
      <label className={cn("flex h-10 w-24 items-center justify-end gap-1 rounded-full px-3.5 font-mono text-sm font-medium", fieldSurface)}>
        <input name="sample_rate" type="number" min="0" max="100" step="any" required aria-label="Record rate (%)" value={rate}
          onChange={(event) => setRate(event.target.value)} className={cn("w-full min-w-0 bg-transparent text-right outline-none", noSpinner)} />
        <span className="text-muted-foreground">%</span>
      </label>
    </div>
  );
}

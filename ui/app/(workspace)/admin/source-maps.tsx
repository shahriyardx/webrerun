import { useId, useRef, useState } from "react";
import { Controller } from "react-hook-form";
import { CircleAlert, CircleCheck, FileText, Link, Link2Off, ListTree, Upload, X } from "lucide-react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { IconTile } from "@/components/ui/icon-tile";
import { FieldMessage, invalid, useZodForm } from "@/lib/form";
import { formatBytes } from "@/lib/format";
import type { Project } from "@/lib/models";
import { sourceMapSchema } from "./form-data";
import { saveSourceMap } from "./source-map-actions";
import { IconInput, Row, Section, SectionHeader, fieldLabel, hint, smallTile } from "./parts";

export function SourceMapCard({ project }: { project: Pick<Project, "id" | "name"> }) {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [state, setState] = useState("");
  const form = useZodForm(sourceMapSchema, { script: "", map: null, operation: "upload" });
  const { errors, isSubmitting: pending } = form.formState;
  const file = form.watch("map");
  const submit = form.handleSubmit(async (values, event) => {
    const result = await saveSourceMap(project.id, values);
    setState(result);
    if (result.endsWith("saved.") || result.endsWith("removed.")) {
      form.reset();
      (event?.target as HTMLFormElement | undefined)?.reset(); // the file input keeps its file otherwise
    }
  });
  const saved = state.endsWith("saved.") || state.endsWith("removed.");

  return (
    <Section>
      <SectionHeader tile={<IconTile tone="violet" className={smallTile}><ListTree /></IconTile>} title="Source maps"
        description={<>Turn minified stack traces in <b className="font-semibold text-foreground">{project.name}</b> into original files and lines.</>} />
      <form onSubmit={submit} noValidate>
        <Row title="Upload a map" description="Use a version 3 map, up to 4 MiB, for the exact script URL shown in the stack. Uploading again for the same URL replaces it.">
          <div>
            <label htmlFor={id + "-script"} className={fieldLabel}>Compiled script URL</label>
            <IconInput id={id + "-script"} icon={<Link />} type="url" inputClassName="font-mono text-[13px]"
              placeholder="https://app.example.com/assets/app.js" {...invalid(id + "-script", errors.script)} {...form.register("script")} />
            <FieldMessage id={id + "-script"} error={errors.script} />
          </div>
          <div>
            <label htmlFor={id + "-map"} className={fieldLabel}>Source map file</label>
            <div className={cn(
              "relative flex items-center gap-3.5 rounded-xl border-[1.5px] border-dashed border-foreground/18 bg-surface-box py-4 pr-4 pl-[18px] transition-colors hover:border-primary/55 has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
              file && "border-solid border-primary/40 bg-[color-mix(in_srgb,var(--primary)_6%,var(--surface-1))]",
              errors.map && "border-destructive/60",
            )}>
              <Controller control={form.control} name="map" render={({ field }) => (
                <input ref={fileInput} id={id + "-map"} type="file" accept=".map,application/json" {...invalid(id + "-map", errors.map)}
                  onChange={(event) => field.onChange(event.target.files?.[0] ?? null)} onBlur={field.onBlur} className="absolute inset-0 cursor-pointer opacity-0" />
              )} />
              <IconTile tone={file ? "violet" : "plain"} size="md" className="rounded-[12px]"><FileText /></IconTile>
              <div className="min-w-0">
                {file ? <>
                  <b className="block truncate font-mono font-medium">{file.name}</b>
                  <small className="text-[12.5px] text-muted-foreground">{formatBytes(file.size)} · ready to upload</small>
                </> : <>
                  <b className="block font-semibold">Choose a source map</b>
                  <small className="text-[12.5px] text-muted-foreground">Version 3, up to 4 MiB</small>
                </>}
              </div>
              <div className="ml-auto flex items-center gap-1.5">
                <span className="font-semibold text-primary">{file ? "Replace" : "Browse"}</span>
                {file && <Button type="button" variant="ghost" size="icon-sm" aria-label="Clear file" className="relative z-10" onClick={() => {
                  if (fileInput.current) fileInput.current.value = "";
                  form.setValue("map", null, { shouldValidate: form.formState.isSubmitted });
                }}><X /></Button>}
              </div>
            </div>
            <FieldMessage id={id + "-map"} error={errors.map} />
            <p className={cn(hint, "mt-2")}>Drop a <code>.map</code> file here or browse. JSON only.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* Both submit the form; the click says which, before the submit event reads it. */}
            <Button type="submit" disabled={pending} onClick={() => form.setValue("operation", "upload")}><Upload data-icon="inline-start" />Upload map</Button>
            <Button type="submit" variant="outline" disabled={pending} onClick={() => form.setValue("operation", "remove")}><Link2Off data-icon="inline-start" />Remove map</Button>
          </div>
          <div role="status" className="empty:hidden">
            {state && (
              <p className={cn("flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px]", saved ? "bg-success-soft" : "bg-destructive/10 text-destructive")}>
                {saved ? <CircleCheck className="size-[18px] shrink-0 text-success" /> : <CircleAlert className="size-[18px] shrink-0" />}{state}
              </p>
            )}
          </div>
        </Row>
      </form>
    </Section>
  );
}

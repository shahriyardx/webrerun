import { useId, useRef, useState } from "react";
import { Controller } from "react-hook-form";
import { CircleAlert, CircleCheck, FileText, Link, Link2Off, Upload, X } from "lucide-react";
import { cn } from "@/lib/utils";

import { Button, buttonVariants } from "@/components/ui/button";
import { FieldMessage, invalid, useZodForm } from "@/lib/form";
import { formatBytes } from "@/lib/format";
import type { Project } from "@/lib/models";
import { sourceMapSchema } from "./form-data";
import { saveSourceMap } from "./source-map-actions";
import { IconInput, Section, SectionHeader, SettingGroup, SettingRow } from "./parts";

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
    <Section className="@container">
      <SectionHeader title="Source maps"
        description="Turn minified stack traces into original files and lines. Version 3, up to 4 MiB; uploading again for the same URL replaces it." />
      <form onSubmit={submit} noValidate>
        <SettingGroup>
          <SettingRow title="Compiled script URL" htmlFor={id + "-script"} description="The exact script URL shown in the stack.">
            <div>
              <IconInput id={id + "-script"} icon={<Link />} type="url" inputClassName="font-mono text-[13px]"
                placeholder="https://app.example.com/assets/app.js" {...invalid(id + "-script", errors.script)} {...form.register("script")} />
              <FieldMessage id={id + "-script"} error={errors.script} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                {/* The file input covers this button, so a click or a dropped file both reach it. */}
                <span className={cn(buttonVariants({ variant: "outline", size: "sm" }), "relative has-focus-visible:ring-3 has-focus-visible:ring-ring/50 max-sm:h-11 max-sm:w-full max-sm:border-dashed",
                  errors.map && "shadow-[0_0_0_1px_var(--destructive)]")}>
                  <Controller control={form.control} name="map" render={({ field }) => (
                    <input ref={fileInput} type="file" accept=".map,application/json" aria-label="Source map file" {...invalid(id + "-map", errors.map)}
                      onChange={(event) => field.onChange(event.target.files?.[0] ?? null)} onBlur={field.onBlur} className="absolute inset-0 cursor-pointer opacity-0" />
                  )} />
                  <FileText data-icon="inline-start" />{file ? "Replace .map file" : "Choose .map file"}
                </span>
                <span className={cn("min-w-0 truncate text-xs text-muted-foreground", !file && "max-sm:hidden")}>
                  {file ? <><b className="font-mono font-medium text-foreground">{file.name}</b> · {formatBytes(file.size)}</> : "No file chosen"}
                </span>
                {file && <Button type="button" variant="ghost" size="icon-xs" aria-label="Clear file" onClick={() => {
                  if (fileInput.current) fileInput.current.value = "";
                  form.setValue("map", null, { shouldValidate: form.formState.isSubmitted });
                }}><X /></Button>}
                <span className="ml-auto flex gap-2 max-sm:ml-0 max-sm:grid max-sm:w-full max-sm:grid-cols-2">
                  {/* Upload is the form's only submit button, so Enter in the URL box never removes a map. */}
                  <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={(event) => {
                    form.setValue("operation", "remove");
                    event.currentTarget.form?.requestSubmit();
                  }}>
                    <Link2Off data-icon="inline-start" />Remove map
                  </Button>
                  <Button type="submit" variant="outline" size="sm" disabled={pending} onClick={() => form.setValue("operation", "upload")}><Upload data-icon="inline-start" />Upload map</Button>
                </span>
              </div>
              <FieldMessage id={id + "-map"} error={errors.map} />
            </div>
            <div role="status" className="empty:hidden">
              {state && (
                <p className={cn("flex items-center gap-2 rounded-control px-3.5 py-2.5 text-[13px]", saved ? "bg-success-soft" : "bg-destructive/10 text-destructive")}>
                  {saved ? <CircleCheck className="size-[18px] shrink-0 text-success" /> : <CircleAlert className="size-[18px] shrink-0" />}{state}
                </p>
              )}
            </div>
          </SettingRow>
        </SettingGroup>
      </form>
    </Section>
  );
}

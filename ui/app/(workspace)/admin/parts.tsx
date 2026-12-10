"use client";

import { useState } from "react";
import { Check, CircleAlert, CircleCheck, Copy } from "lucide-react";
import { cn } from "cn";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { IconTile, type TileTone } from "@/components/ui/icon-tile";
import { Switch } from "@/components/ui/switch";
import { initial } from "@/lib/format";
import type { Project } from "@/lib/models";
import type { FormState } from "./actions";

// Shared pieces of the Administration page, sized from docs/mockups/11-admin.html.

export const fieldLabel = "mb-1.5 block text-[13px] font-medium";
export const hint = "text-[12.5px] text-muted-foreground [&_code]:font-mono [&_code]:text-xs";
export const fieldSurface =
  "bg-field shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_7%,transparent),inset_0_1px_2px_rgb(0_0_0/0.04)] transition-shadow focus-within:bg-surface focus-within:shadow-(--quiet-hover)";
export const noSpinner = "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";
export const smallTile = "size-7 rounded-[9px] [&_svg]:size-4";

export function Section({ className, ...props }: React.ComponentProps<"section">) {
  return <section className={cn("rounded-2xl bg-surface shadow-(--hairline) animate-in fade-in-0 slide-in-from-bottom-1.5 duration-500", className)} {...props} />;
}

export function SectionHeader({ title, description, tile, children }: {
  title: React.ReactNode; description?: React.ReactNode; tile?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3.5 px-6 py-5">
      <div className="flex min-w-0 items-center gap-2.5">
        {tile}
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em]">{title}</h2>
          {description && <p className="text-[13px] text-muted-foreground">{description}</p>}
        </div>
      </div>
      {children && <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** Settings row: title and help on the left, controls on the right. */
export function Row({ title, description, htmlFor, icon, className, children }: {
  title: React.ReactNode; description?: React.ReactNode; htmlFor?: string; icon?: React.ReactNode; className?: string; children: React.ReactNode;
}) {
  const titleClass = "flex items-center gap-2 text-sm font-semibold [&_svg]:size-5";
  return (
    // Title above the controls unless the row is wide (64rem+), so narrow cards leave no empty left column.
    <div className="@container border-t border-foreground/7">
    <div className="grid gap-4 px-6 py-[22px] @5xl:grid-cols-[240px_minmax(0,1fr)] @5xl:gap-10">
      <div>
        {htmlFor ? <label htmlFor={htmlFor} className={titleClass}>{icon}{title}</label> : <h3 className={titleClass}>{icon}{title}</h3>}
        {description && <p className="mt-1 text-[13px] text-muted-foreground [&_code]:font-mono [&_code]:text-xs">{description}</p>}
      </div>
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3", className)}>{children}</div>
    </div>
    </div>
  );
}

/** Save bar: sticks to the bottom of the window while its card is on screen, so long forms always show their save button. */
export function SectionFooter({ actions, children }: { actions: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-2.5 rounded-b-2xl border-t border-foreground/7 bg-surface-box px-6 py-3.5 text-[13px] text-muted-foreground [&>svg]:size-[18px] [&>svg]:shrink-0">
      {children}
      <div className="ml-auto flex gap-2">{actions}</div>
    </div>
  );
}

/** Footer text: the action's result, or the idle hint. */
export function FooterStatus({ state, children }: { state: FormState; children?: React.ReactNode }) {
  if (state.error) return <p role="alert" className="inline-flex items-center gap-1.5 font-medium text-destructive"><CircleAlert className="size-[18px] shrink-0" />{state.error}</p>;
  if (state.message) return <p role="status" className="inline-flex items-center gap-1.5 font-medium text-success"><CircleCheck className="size-[18px] shrink-0" />{state.message}</p>;
  return children;
}

export function Feedback({ state }: { state: FormState }) {
  if (!state.error) return null;
  return <Alert variant="destructive"><AlertDescription>{state.error}</AlertDescription></Alert>;
}

/** The mockup's rounded field: optional leading icon, a bare input, optional trailing content. */
export function IconInput({ icon, className, inputClassName, children, ...props }: React.ComponentProps<"input"> & {
  icon?: React.ReactNode; inputClassName?: string;
}) {
  return (
    <div className={cn("flex h-10 min-w-0 items-center gap-2.5 rounded-full px-3.5 text-muted-foreground [&>svg]:size-[19px] [&>svg]:shrink-0", fieldSurface, className)}>
      {icon}
      <input className={cn("h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground", inputClassName)} {...props} />
      {children}
    </div>
  );
}

/** Pill segmented control over native radios, so it posts with the form. */
export function Segmented({ name, label, options, defaultValue, onValueChange }: {
  name: string; label: string; defaultValue: string; onValueChange?: (value: string) => void;
  options: { value: string; label: string; icon?: React.ReactNode }[];
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex h-10 w-fit max-w-full shrink-0 rounded-full bg-field p-1 shadow-[inset_0_1px_1px_rgb(0_0_0/0.04),0_0_0_1px_color-mix(in_srgb,var(--border)_50%,transparent)]">
      {options.map((option) => (
        <label key={option.value} className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-sm font-medium whitespace-nowrap text-foreground/60 transition hover:text-foreground has-checked:bg-card has-checked:text-foreground has-checked:shadow-[0_1px_2px_rgb(0_0_0/0.12),inset_0_1px_0_rgb(255_255_255/0.06),0_0_0_1px_color-mix(in_srgb,var(--border)_60%,transparent)] has-focus-visible:ring-3 has-focus-visible:ring-ring/50 dark:has-checked:bg-background [&_svg]:size-[18px]">
          <input type="radio" className="sr-only" name={name} value={option.value} defaultChecked={option.value === defaultValue}
            onChange={(event) => onValueChange?.(event.target.value)} />
          {option.icon}{option.label}
        </label>
      ))}
    </div>
  );
}

/** A switch row: icon, title, help text and the switch on the right. */
export function Toggle({ name, icon, title, description, defaultChecked }: {
  name: string; icon: React.ReactNode; title: string; description: React.ReactNode; defaultChecked?: boolean;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3.5 rounded-xl px-3 py-2.5 transition-colors hover:bg-surface-box [&>svg]:mt-px [&>svg]:size-5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground">
      {icon}
      <span className="grid min-w-0">
        <span className="font-semibold">{title}</span>
        <span className="text-[13px] text-muted-foreground [&_code]:font-mono [&_code]:text-xs">{description}</span>
      </span>
      <Switch name={name} defaultChecked={defaultChecked} className="mt-0.5 ml-auto" />
    </label>
  );
}

export function CopyButton({ text, label, className, children = "Copy" }: { text: string; label: string; className?: string; children?: string }) {
  const [status, setStatus] = useState("");
  return (
    <Button type="button" variant="outline" size="sm" aria-label={label} className={className} onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        setStatus("Copied");
      } catch {
        setStatus("Copy failed");
      }
      setTimeout(() => setStatus(""), 1500);
    }}>
      {status === "Copied" ? <Check data-icon="inline-start" className="text-success" /> : <Copy data-icon="inline-start" />}
      {status || children}
    </Button>
  );
}

const TOKENS = /("[^"]*")|(<\/?[A-Za-z]+|\/?>|\b(?:import|from)\b)|([\w-]+(?==)|\w+(?=:)|\basync\b)|(\w+(?=\())|(window\.|\/\/[^\n]*)/g;
const TOKEN_CLASSES = [
  "text-[color-mix(in_srgb,var(--chart-2)_70%,var(--foreground))]",
  "text-[color-mix(in_srgb,var(--chart-5)_80%,var(--foreground))]",
  "text-[color-mix(in_srgb,var(--chart-4)_80%,var(--foreground))]",
  "text-primary",
  "text-muted-foreground",
];

function highlight(code: string) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of code.matchAll(TOKENS)) {
    parts.push(code.slice(last, match.index));
    const kind = match.slice(1).findIndex(Boolean);
    parts.push(<span key={match.index} className={TOKEN_CLASSES[kind]}>{match[0]}</span>);
    last = match.index + match[0].length;
  }
  parts.push(code.slice(last));
  return parts;
}

export function CodeBlock({ icon, title, note, code }: { icon: React.ReactNode; title: string; note?: string; code: string }) {
  return (
    <div className="overflow-hidden rounded-xl bg-surface-box shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_6%,transparent)]">
      <div className="flex h-[42px] items-center gap-2 border-b border-foreground/6 pr-1.5 pl-3.5 text-[12.5px] font-medium text-muted-foreground [&>svg]:size-[17px]">
        {icon}{title}{note && <span className="font-normal">· {note}</span>}
        <CopyButton text={code} label={"Copy " + title.toLowerCase()} className="ml-auto h-[30px]" />
      </div>
      <pre className="px-3.5 py-3 font-mono text-[12.5px] leading-[1.65] break-all whitespace-pre-wrap select-all">{highlight(code)}</pre>
    </div>
  );
}

const TONES: TileTone[] = ["primary", "violet", "teal", "amber", "pink", "emerald", "sky", "red"];

/** A project's letter tile; the colour is stable per project. */
export function ProjectTile({ project, size, className }: { project: Pick<Project, "id" | "name">; size?: "sm" | "md"; className?: string }) {
  const tone = TONES[[...project.id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % TONES.length];
  return (
    <IconTile tone={tone} size={size} className={cn(size === "md" && "rounded-[12px]", className)}>
      <span className="font-bold">{initial(project.name)}</span>
    </IconTile>
  );
}

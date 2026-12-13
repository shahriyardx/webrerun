import { useState } from "react";
import { Check, CircleAlert, CircleCheck, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { FormState } from "./actions";

// Shared pieces of the Administration page, sized from docs/mockups/11-admin.html.

export const fieldLabel = "mb-1.5 block text-[13px] font-medium";
export const hint = "text-[12.5px] text-muted-foreground [&_code]:font-mono [&_code]:text-xs";
export const fieldSurface =
  "bg-field shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_7%,transparent),inset_0_1px_2px_rgb(0_0_0/0.04)] transition-shadow focus-within:bg-surface focus-within:shadow-(--quiet-hover) " +
  // Invalid: the field itself, or a wrapper around one (IconInput, the steppers), gets the destructive ring of ui/input.
  "aria-invalid:shadow-[0_0_0_1px_var(--destructive)] aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 " +
  "has-[input[aria-invalid=true]]:shadow-[0_0_0_1px_var(--destructive)] has-[input[aria-invalid=true]]:ring-3 has-[input[aria-invalid=true]]:ring-destructive/20 dark:has-[input[aria-invalid=true]]:ring-destructive/40";
export const noSpinner = "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";
export const smallTile = "size-7 rounded-control [&_svg]:size-4";

export function Section({ className, ...props }: React.ComponentProps<"section">) {
  return <section className={cn("rounded-card bg-surface shadow-(--hairline) animate-in fade-in-0 slide-in-from-bottom-1.5 duration-500", className)} {...props} />;
}

export function SectionHeader({ title, description, tile, children }: {
  title: React.ReactNode; description?: React.ReactNode; tile?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3.5 px-6 py-5 max-sm:px-4">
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
    // One column: the title and its help above the controls, so no empty column sits beside them.
    <div className="border-t border-foreground/7">
    <div className="grid gap-3.5 px-6 py-[22px]">
      <div>
        {htmlFor ? <label htmlFor={htmlFor} className={titleClass}>{icon}{title}</label> : <h3 className={titleClass}>{icon}{title}</h3>}
        {description && <p className="mt-1 text-[13px] text-muted-foreground [&_code]:font-mono [&_code]:text-xs">{description}</p>}
      </div>
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3", className)}>{children}</div>
    </div>
    </div>
  );
}

const rowTitle = "block text-[13.5px] font-semibold";
const rowHelp = "mt-0.5 text-[12.5px] text-muted-foreground [&_code]:font-mono [&_code]:text-xs";
/** The primary bar at a row's left edge that marks an unsaved change. */
const changedMark = "before:absolute before:inset-y-3.5 before:left-0 before:w-[3px] before:rounded-r-full before:bg-primary";

/**
 * Projects page settings row: title and help on the left, the control on the right (stacked when the card is narrow).
 * Put rows in a SettingGroup, inside a Section with `@container`.
 */
export function SettingRow({ title, description, htmlFor, changed, className, children }: {
  title: React.ReactNode; description?: React.ReactNode; htmlFor?: string; changed?: boolean; className?: string; children: React.ReactNode;
}) {
  return (
    <div className={cn("relative grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-3 px-6 py-4 max-sm:px-4 @2xl:grid-cols-[260px_minmax(0,1fr)]", changed && changedMark)}>
      <div>
        {htmlFor ? <label htmlFor={htmlFor} className={rowTitle}>{title}</label> : <span className={rowTitle}>{title}</span>}
        {description && <p className={rowHelp}>{description}</p>}
      </div>
      <div className={cn("@container grid min-w-0 content-start gap-2", className)}>{children}</div>
    </div>
  );
}

/** A settings row whose whole width is the switch's label: title and help left, switch right. */
export function SwitchRow({ title, description, checked, onCheckedChange, changed }: {
  title: string; description: React.ReactNode; checked: boolean; onCheckedChange: (checked: boolean) => void; changed?: boolean;
}) {
  return (
    <label className={cn("relative flex cursor-pointer items-center gap-8 px-6 py-4 transition-colors hover:bg-surface-box max-sm:gap-4 max-sm:px-4", changed && changedMark)}>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-medium">{title}</span>
        <span className={cn("block", rowHelp)}>{description}</span>
      </span>
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
    </label>
  );
}

/** Rows under an optional small heading, with hairlines between them. */
export function SettingGroup({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="border-t border-foreground/7">
      {title && <h3 className="px-6 pt-3.5 text-xs font-semibold text-muted-foreground max-sm:px-4">{title}</h3>}
      <div className="divide-y divide-foreground/7">{children}</div>
    </div>
  );
}

/** Save bar: on wide screens it sticks to the bottom of the window while its card is on screen; on phones it stays in place. */
export function SectionFooter({ actions, children }: { actions: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="z-10 flex lg:sticky lg:bottom-0 flex-wrap items-center gap-2.5 rounded-b-card border-t border-foreground/7 bg-surface-box px-6 py-3.5 text-[13px] text-muted-foreground [&>svg]:size-[18px] [&>svg]:shrink-0">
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
    <div className={cn("flex h-10 min-w-0 items-center gap-2.5 rounded-control px-3.5 text-muted-foreground [&>svg]:size-[19px] [&>svg]:shrink-0", fieldSurface, className)}>
      {icon}
      <input className={cn("h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground", inputClassName)} {...props} />
      {children}
    </div>
  );
}

/**
 * One-of-many pill over native radios. When its row is narrower than 32rem it either stacks into radio cards
 * (showing each option's description) or, with `stack={false}`, stretches to share the full width.
 */
export function Segmented({ name, label, options, value, onValueChange, stack = true }: {
  name: string; label: string; value: string; onValueChange: (value: string) => void; stack?: boolean;
  options: { value: string; label: React.ReactNode; description?: string; icon?: React.ReactNode }[];
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn(
      "inline-flex h-10 w-fit max-w-full shrink-0 rounded-control bg-field p-1 shadow-[inset_0_1px_1px_rgb(0_0_0/0.04),0_0_0_1px_color-mix(in_srgb,var(--border)_50%,transparent)]",
      stack ? "@max-lg:grid @max-lg:h-auto @max-lg:w-full @max-lg:gap-2 @max-lg:rounded-none @max-lg:bg-transparent @max-lg:p-0 @max-lg:shadow-none" : "@max-lg:flex @max-lg:w-full")}>
      {options.map((option) => (
        <label key={option.value} className={cn(
          "group/option inline-flex cursor-pointer items-center gap-1.5 rounded-item px-3.5 text-sm font-medium whitespace-nowrap text-foreground/60 transition hover:text-foreground has-checked:bg-card has-checked:text-foreground has-checked:shadow-[0_1px_2px_rgb(0_0_0/0.12),inset_0_1px_0_rgb(255_255_255/0.06),0_0_0_1px_color-mix(in_srgb,var(--border)_60%,transparent)] has-focus-visible:ring-3 has-focus-visible:ring-ring/50 dark:has-checked:bg-background [&_svg]:size-[18px]",
          stack
            ? "@max-lg:items-start @max-lg:gap-3 @max-lg:rounded-control @max-lg:p-3.5 @max-lg:whitespace-normal @max-lg:text-foreground @max-lg:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_10%,transparent)] @max-lg:has-checked:bg-primary/8 @max-lg:has-checked:shadow-[inset_0_0_0_1.5px_var(--primary)] dark:@max-lg:has-checked:bg-primary/10"
            : "@max-lg:flex-1 @max-lg:justify-center @max-lg:px-2")}>
          <input type="radio" className="sr-only" name={name} value={option.value} checked={option.value === value}
            onChange={(event) => onValueChange(event.target.value)} />
          {stack && <span aria-hidden className="mt-px hidden size-[18px] shrink-0 rounded-full shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--foreground)_30%,transparent)] group-has-checked/option:bg-white group-has-checked/option:shadow-[inset_0_0_0_5px_var(--primary)] @max-lg:block" />}
          {option.icon && <span className={cn("contents", stack && "@max-lg:hidden")}>{option.icon}</span>}
          <span className="grid">
            {option.label}
            {stack && option.description && <span className="hidden text-[12.5px] font-normal text-muted-foreground @max-lg:block">{option.description}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}

/** Radio choices drawn as cards (dot, title, help line) at every width; two across when the row is wide. */
export function RadioCards({ name, label, options, value, onValueChange }: {
  name: string; label: string; value: string; onValueChange: (value: string) => void;
  options: { value: string; label: React.ReactNode; description?: string }[];
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-2 @lg:grid-cols-2">
      {options.map((option) => (
        <label key={option.value} className="group/option flex cursor-pointer items-start gap-3 rounded-control p-3.5 text-sm font-medium shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_10%,transparent)] transition has-checked:bg-primary/8 has-checked:shadow-[inset_0_0_0_1.5px_var(--primary)] has-focus-visible:ring-3 has-focus-visible:ring-ring/50 dark:has-checked:bg-primary/10">
          <input type="radio" className="sr-only" name={name} value={option.value} checked={option.value === value}
            onChange={(event) => onValueChange(event.target.value)} />
          <span aria-hidden className="mt-px size-[18px] shrink-0 rounded-full shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--foreground)_30%,transparent)] group-has-checked/option:bg-white group-has-checked/option:shadow-[inset_0_0_0_5px_var(--primary)]" />
          <span className="grid">
            {option.label}
            {option.description && <span className="text-[12.5px] font-normal text-muted-foreground">{option.description}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}

export function CopyButton({ text, label, className, variant = "outline", children = "Copy", compact }: {
  text: string; label: string; className?: string; variant?: "outline" | "ghost"; children?: string;
  /** Icon only on phones (the aria-label still names it). */
  compact?: boolean;
}) {
  const [status, setStatus] = useState("");
  return (
    <Button type="button" variant={variant} size="sm" aria-label={label} className={className} onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        setStatus("Copied");
      } catch {
        setStatus("Copy failed");
      }
      setTimeout(() => setStatus(""), 1500);
    }}>
      {status === "Copied" ? <Check data-icon="inline-start" className="text-success" /> : <Copy data-icon="inline-start" />}
      <span className={cn(compact && "max-sm:sr-only")}>{status || children}</span>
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
    <div className="overflow-hidden rounded-menu bg-surface-box shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_6%,transparent)]">
      <div className="flex h-[42px] items-center gap-2 border-b border-foreground/6 pr-1.5 pl-3.5 text-[12.5px] font-medium text-muted-foreground [&>svg]:size-[17px]">
        {icon}<span className="whitespace-nowrap">{title}</span>{note && <span className="min-w-0 truncate font-normal">· {note}</span>}
        <CopyButton text={code} label={"Copy " + title.toLowerCase()} className="ml-auto h-[30px] shrink-0 max-sm:w-[34px] max-sm:p-0!" compact />
      </div>
      <pre className="overflow-x-auto px-3.5 py-3 font-mono text-[12.5px] leading-[1.65] break-all whitespace-pre-wrap select-all max-sm:break-normal max-sm:whitespace-pre">{highlight(code)}</pre>
    </div>
  );
}

"use client";

import { useState } from "react";
import { Check, ChevronDown, Copy, Download, Eye, EyeOff } from "lucide-react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BAD, BTN } from "./styles";


/** A status line with a toggle that opens a setup panel (body, then a footer with Cancel and the actions). */
export function Disclosure({ id, status, label, defaultOpen, note, actions, children }: {
  id: string;
  status: React.ReactNode;
  label: string;
  defaultOpen: boolean;
  note: React.ReactNode;
  actions: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <>
      <div className="flex min-h-8 items-center gap-2.5">
        {status}
        <div className="ml-auto flex gap-1.5">
          <Button type="button" variant="outline" size="sm" className={BTN} aria-expanded={open} aria-controls={id}
            onClick={() => setOpen(!open)}>
            {label}<ChevronDown className={cn("size-[18px] transition-transform", open && "rotate-180")} />
          </Button>
        </div>
      </div>
      <div id={id} hidden={!open} className="rounded-lg bg-surface-box shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)]">
        <div className="p-4">{children}</div>
        <div data-slot="panel-footer" className="flex items-center gap-2 border-t border-foreground/7 py-2 pr-2 pl-4 text-[12.5px] text-muted-foreground">
          {note}
          <div className="ml-auto flex gap-1.5">
            <Button type="button" variant="ghost" size="sm" className={cn(BTN, "text-muted-foreground")} onClick={() => setOpen(false)}>Cancel</Button>
            {actions}
          </div>
        </div>
      </div>
    </>
  );
}

export function CopyButton({ text, children = "Copy", className }: { text: string; children?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button type="button" variant="outline" size="sm" className={cn(BTN, className)} onClick={async () => {
      await navigator.clipboard?.writeText(text).catch(() => undefined);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }}>
      {copied ? <><Check className="text-success" />Copied</> : <><Copy />{children}</>}
    </Button>
  );
}

export function DownloadButton({ text, filename }: { text: string; filename: string }) {
  return (
    <Button type="button" variant="outline" size="sm" className={BTN} onClick={() => {
      const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: filename });
      a.click();
      URL.revokeObjectURL(url);
    }}>
      <Download />Download
    </Button>
  );
}

/** A submit button that asks first, for removals and turning a method off. */
export function ConfirmButton({ ask, className, ...props }: React.ComponentProps<typeof Button> & { ask: string }) {
  return (
    <Button type="submit" variant="ghost" size="sm" className={cn(BTN, BAD, className)} {...props}
      onClick={(e) => { if (!window.confirm(ask)) e.preventDefault(); }} />
  );
}

export function PasswordInput({ className, ...props }: React.ComponentProps<typeof Input>) {
  const [shown, setShown] = useState(false);
  return (
    <>
      <Input {...props} type={shown ? "text" : "password"} className={cn("pr-10", className)} />
      <Button type="button" variant="ghost" size="icon-sm" className="absolute top-1/2 right-1 size-7 -translate-y-1/2 rounded-md text-muted-foreground"
        title={shown ? "Hide password" : "Show password"} aria-label={shown ? "Hide password" : "Show password"} onClick={() => setShown(!shown)}>
        {shown ? <EyeOff /> : <Eye />}
      </Button>
    </>
  );
}

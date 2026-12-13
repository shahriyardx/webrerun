import { Play } from "lucide-react";

import { cn } from "@/lib/utils";

/** Card header from the mockup: 16px title, 13px muted line, actions on the right. */
export function CardHead({ title, sub, children, className }: {
  title: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode; className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-3 px-[22px] pt-5", className)}>
      <div className="min-w-0">
        <h3 className="text-base font-semibold tracking-[-0.01em]">{title}</h3>
        {sub && <p className="text-[13px] text-muted-foreground">{sub}</p>}
      </div>
      {children && <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** Soft inset panel used for "nothing to show yet" states. */
export function EmptyBox({ art, title, children }: { art: React.ReactNode; title: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="m-4 grid justify-items-center gap-2 rounded-menu bg-surface-box bg-[radial-gradient(120%_80%_at_50%_0%,color-mix(in_srgb,var(--primary)_12%,transparent),transparent_70%)] px-5 pt-10 pb-10 text-center shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_6%,transparent)]">
      {art}
      <h4 className="mt-1 text-[15px] font-semibold">{title}</h4>
      <p className="max-w-[300px] text-[13px] text-muted-foreground">{children}</p>
    </div>
  );
}

export function GhostFunnel() {
  return (
    <div aria-hidden className="flex h-14 items-end gap-1.5">
      {[["100%", 1], ["68%", 0.8], ["44%", 0.6], ["24%", 0.45]].map(([height, opacity]) => (
        <i key={height} style={{ height, opacity }}
          className="w-[26px] rounded-item bg-primary/22 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_25%,transparent)]" />
      ))}
    </div>
  );
}

/** Filled play-circle (lucide's CirclePlay paints its circle over the triangle). */
export function PlayDot() {
  return (
    <span aria-hidden className="grid size-4 shrink-0 place-items-center rounded-full bg-primary">
      <Play className="ml-px size-2 fill-surface text-surface" />
    </span>
  );
}

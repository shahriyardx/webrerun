// Shared look for every floating menu (select, dropdown, popover), from the approved mockups.
export const floatingSurface =
  "z-50 rounded-menu bg-popover text-popover-foreground shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_10%,transparent),0_24px_48px_-12px_rgb(0_0_0/0.25)] dark:bg-[oklch(0.225_0_0)] dark:shadow-[0_0_0_1px_oklch(1_0_0/12%),0_24px_48px_-12px_rgb(0_0_0/0.7)] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0"

export const menuItem =
  "relative flex h-9 cursor-pointer items-center gap-2.5 rounded-item px-2.5 text-sm outline-none select-none data-[highlighted]:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50 dark:data-[highlighted]:bg-[oklch(0.27_0_0)] [&_svg]:size-4 [&_svg]:shrink-0 [&_svg:not([class*='text-'])]:text-muted-foreground"

export const quietTrigger =
  "inline-flex h-10 min-w-0 items-center gap-2 rounded-control bg-(--quiet-bg) px-4 text-sm font-medium text-foreground shadow-(--quiet-ring) transition outline-none hover:shadow-(--quiet-hover) focus-visible:shadow-(--quiet-hover) data-[state=open]:text-primary data-[state=open]:shadow-(--quiet-hover) disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg:not([class*='text-'])]:text-muted-foreground"

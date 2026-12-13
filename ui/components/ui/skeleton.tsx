import { cn } from "@/lib/utils"

/** A grey placeholder block that pulses while its content loads. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="skeleton" aria-hidden className={cn("animate-pulse rounded-item bg-foreground/[0.07]", className)} {...props} />
}

export { Skeleton }

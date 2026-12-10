import { cn } from "cn"

export function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-md bg-foreground/10 px-1.5 font-mono text-[11px] font-medium text-foreground",
        className,
      )}
      {...props}
    />
  )
}

import { cn } from "@/lib/utils"

/**
 * The Board UI icon square, as in sc-dash: a colour tone is a solid square lit
 * from the top with a thin inner highlight; "plain" is a light square with a
 * hairline edge, for rows where colour would be noise.
 */
const TONES = {
  plain: "bg-(--quiet-bg) text-muted-foreground shadow-[0_1px_1px_rgb(0_0_0/0.05)] ring-1 ring-border/70",
  primary: "bg-primary text-white",
  violet: "bg-violet-500 text-white",
  teal: "bg-teal-500 text-white",
  amber: "bg-amber-500 text-white",
  pink: "bg-pink-500 text-white",
  emerald: "bg-emerald-500 text-white",
  sky: "bg-sky-500 text-white",
  red: "bg-red-500 text-white",
} as const

export type TileTone = keyof typeof TONES

const SIZES = {
  sm: "size-8 rounded-control [&_svg]:size-4",
  md: "size-10 rounded-control [&_svg]:size-[18px]",
  lg: "size-11 rounded-control [&_svg]:size-5",
} as const

export function IconTile({ tone = "plain", size = "sm", className, children }: {
  tone?: TileTone
  size?: keyof typeof SIZES
  className?: string
  children: React.ReactNode
}) {
  return (
    <span
      data-slot="icon-tile"
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center",
        tone !== "plain" && "bg-linear-to-b from-white/20 to-black/10 shadow-[inset_0_1px_0_rgb(255_255_255/0.3)]",
        TONES[tone],
        SIZES[size],
        className,
      )}
    >
      {children}
    </span>
  )
}

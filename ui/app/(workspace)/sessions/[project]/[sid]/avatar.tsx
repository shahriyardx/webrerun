import { cn } from "@/lib/utils";

const COLORS = ["#6366f1", "#10b981", "#f59e0b", "#0ea5e9", "#ec4899", "#8b5cf6", "#14b8a6", "#ef4444"];

/** Round initials badge with a colour that stays the same for the same name. */
export function Avatar({ name, className }: { name: string; className?: string }) {
  const words = name.split("@")[0].split(/[\s._-]+/).filter(Boolean);
  const initials = words.slice(0, 2).map((word) => word[0]).join("").toUpperCase() || "?";
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return (
    <span aria-hidden style={{ background: COLORS[Math.abs(hash) % COLORS.length] }}
      className={cn("grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold text-white", className)}>
      {initials}
    </span>
  );
}

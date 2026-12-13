import type { LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

type Stat = { icon: LucideIcon; label: string; value: string };

// The BoardUI KPI layout with WebRerun's live metrics and shared shadcn tokens.
export function StatCards({ stats }: { stats: Stat[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {stats.map(({ icon: Icon, label, value }) => (
        <Card key={label} className="shadow-xs">
          <CardContent className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-control bg-accent text-primary"><Icon className="size-5" aria-hidden /></span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-muted-foreground">{label}</p>
              <p className="mt-0.5 truncate text-2xl font-semibold tracking-[-0.04em] tabular-nums">{value}</p>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

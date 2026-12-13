import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, type TooltipContentProps, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ActivityHour, dailyBuckets, share } from "./metrics";

export type { ActivityHour } from "./metrics";

type Row = { start: number; sessions: number; errors: number; clean: number; note?: string };

const hourMS = 3_600_000;
const weekdayFormat = new Intl.DateTimeFormat("en", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const dayFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const hourFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });
const clockFormat = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });
const count = new Intl.NumberFormat("en", { notation: "compact" });
const integer = new Intl.NumberFormat("en");
const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const hairline = "color-mix(in srgb, var(--foreground) 8%, transparent)";

function rows(data: ActivityHour[], daily: boolean): Row[] {
  if (!daily) return data.map(({ hour, sessions, error_sessions }) => ({ start: hour, sessions, errors: error_sessions, clean: sessions - error_sessions }));
  const days = dailyBuckets(data);
  return days.map(({ hour, sessions, error_sessions, hours }, index) => ({
    start: hour, sessions, errors: error_sessions, clean: sessions - error_sessions,
    note: hours >= 24 ? undefined : index === 0
      ? "Partial day · from " + clockFormat.format(hour + (24 - hours) * hourMS)
      : "Partial day · until " + clockFormat.format(hour + hours * hourMS),
  }));
}

function DayTip({ active, payload, daily }: TooltipContentProps & { daily: boolean }) {
  const row = payload?.[0]?.payload as Row | undefined;
  if (!active || !row) return null;
  const rate = share(row.errors, row.sessions);
  return (
    <div className="grid gap-1 rounded-menu bg-popover px-3 py-2 text-xs whitespace-nowrap text-popover-foreground shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_10%,transparent),0_12px_32px_-12px_rgb(0_0_0/.35)]">
      <b className="font-semibold">{daily ? weekdayFormat.format(row.start) : hourFormat.format(row.start) + " UTC"}</b>
      {row.note && <span className="text-muted-foreground">{row.note}</span>}
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <span className="size-2 rounded-xs bg-chart-1" aria-hidden />Sessions
        <em className="ml-auto pl-3.5 text-foreground not-italic tabular-nums">{integer.format(row.sessions)}</em>
      </span>
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <span className="size-2 rounded-xs bg-destructive" aria-hidden />With errors
        <em className="ml-auto pl-3.5 text-foreground not-italic tabular-nums">{integer.format(row.errors)}{rate !== null && " · " + decimal.format(rate) + "%"}</em>
      </span>
    </div>
  );
}

export function ActivityChart({ data, daily }: { data: ActivityHour[]; daily: boolean }) {
  const chart = rows(data, daily);
  const labels = daily && chart.length <= 10;
  const hasSessions = chart.some((row) => row.sessions > 0);
  const tick = (start: number) => daily
    ? (labels ? weekdayFormat : dayFormat).format(start)
    : start % (4 * hourMS) === 0 ? clockFormat.format(start) : "";
  const top = daily ? 6 : 3;

  return (
    <Card className="min-w-0 gap-2 pb-4">
      <CardHeader className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="grid gap-0.5">
          <CardTitle className="font-semibold"><h2>{daily ? "Sessions per day" : "Sessions per hour"}</h2></CardTitle>
          <CardDescription className="text-[13px]">{daily ? "Daily · UTC" : "Last 24 hours · UTC"}</CardDescription>
        </div>
        <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-xs bg-chart-1" aria-hidden />Sessions</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-xs bg-destructive" aria-hidden />With errors</span>
        </div>
      </CardHeader>
      <CardContent className={daily ? "relative min-h-64 flex-1 px-3" : "relative min-h-48 flex-1 px-3"}>
        <div className="absolute inset-0 px-3">
          {hasSessions ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} margin={{ top: labels ? 20 : 10, right: 8, bottom: 0, left: 0 }}
                barCategoryGap={daily ? "16%" : "14%"} accessibilityLayer>
                <CartesianGrid vertical={false} stroke={hairline} />
                <XAxis dataKey="start" tickLine={false} axisLine={false} interval={daily ? "preserveStartEnd" : 0} minTickGap={6}
                  tickFormatter={tick} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickMargin={8} />
                <YAxis width={36} allowDecimals={false} tickCount={5} tickLine={false} axisLine={false}
                  tickFormatter={(value: number) => count.format(value)} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
                <Tooltip content={(props) => <DayTip {...props} daily={daily} />} isAnimationActive={false}
                  cursor={{ fill: "color-mix(in srgb, var(--foreground) 5%, transparent)", radius: 8 }} />
                <Bar name="With errors" dataKey="errors" stackId="day" fill="var(--destructive)" maxBarSize={56}
                  radius={[0, 0, 2, 2]} isAnimationActive={false} />
                <Bar name="Sessions" dataKey="clean" stackId="day" maxBarSize={56} isAnimationActive={false}
                  fill="color-mix(in srgb, var(--chart-1) 78%, transparent)" activeBar={{ fill: "var(--chart-1)" }}
                  radius={[top, top, 0, 0]}>
                  {labels && <LabelList dataKey="sessions" position="top" offset={6} fontSize={11} fill="var(--muted-foreground)"
                    formatter={(value) => integer.format(Number(value))} />}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="grid h-full place-items-center rounded-menu bg-surface-box px-4 text-center text-sm text-muted-foreground">No sessions started in this period.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

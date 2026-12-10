"use client";

import { useId } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { ChartSpline } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { IconTile } from "@/components/ui/icon-tile";

export type ActivityHour = { hour: number; sessions: number; error_sessions: number };

const hourFormat = new Intl.DateTimeFormat("en", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  hourCycle: "h23", timeZone: "UTC",
});
const dayFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const clockFormat = new Intl.DateTimeFormat("en", {
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC",
});
const count = new Intl.NumberFormat("en", { notation: "compact" });

export function ActivityChart({ data, dailyLabels }: { data: ActivityHour[]; dailyLabels: boolean }) {
  const gradient = useId();
  const tickFormat = dailyLabels ? dayFormat : clockFormat;
  const hasSessions = data.some((hour) => hour.sessions > 0);
  const hourMS = 3_600_000;
  const tickHours = dailyLabels ? 24 * Math.ceil((data.length - 1) / (24 * 7)) : 4;
  const ticks = data.filter(({ hour }) => hour % (tickHours * hourMS) === 0).map(({ hour }) => hour);

  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-3">
          <IconTile tone="primary"><ChartSpline /></IconTile>
          <div className="grid gap-0.5"><CardTitle className="text-base"><h2>Sessions over time</h2></CardTitle><CardDescription>Hourly · UTC</CardDescription></div>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-chart-1" aria-hidden />Sessions</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-destructive" aria-hidden />With errors</span>
        </div>
      </CardHeader>
      <CardContent className="h-72 min-w-0 px-3">
        {hasSessions ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 10, right: 9, bottom: 4, left: 0 }} accessibilityLayer>
              <defs>
                <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-1)" stopOpacity=".24" />
                  <stop offset="100%" stopColor="var(--chart-1)" stopOpacity=".02" />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="color-mix(in srgb, var(--foreground) 7%, transparent)" />
              <XAxis dataKey="hour" type="number" scale="time" domain={["dataMin", "dataMax"]} ticks={ticks}
                tickLine={false} axisLine={false} minTickGap={26}
                tickFormatter={(hour: number) => tickFormat.format(hour)}
                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickMargin={7} />
              <YAxis width={36} allowDecimals={false} tickLine={false} axisLine={false} tickFormatter={(value: number) => count.format(value)}
                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
              <Tooltip labelFormatter={(hour) => hourFormat.format(Number(hour)) + " UTC"}
                contentStyle={{ borderRadius: 14, fontSize: 12, border: 0, background: "var(--popover)", color: "var(--popover-foreground)", boxShadow: "0 0 0 1px color-mix(in srgb, var(--foreground) 10%, transparent), 0 12px 32px -12px rgb(0 0 0 / .3)" }}
                cursor={{ stroke: "color-mix(in srgb, var(--foreground) 15%, transparent)", strokeWidth: 16 }} />
              <Area name="Sessions" dataKey="sessions" type="monotone" strokeWidth={2.4} stroke="var(--chart-1)"
                fill={"url(#" + gradient + ")"} isAnimationActive={false} />
              <Line name="With errors" dataKey="error_sessions" type="monotone" strokeWidth={2} stroke="var(--destructive)"
                dot={false} activeDot={{ r: 3 }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <p className="grid h-full place-items-center rounded-xl bg-surface-box px-4 text-center text-sm text-muted-foreground">No sessions started in this period.</p>
        )}
      </CardContent>
    </Card>
  );
}

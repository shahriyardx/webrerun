"use client";

import { useId } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

// Adapted from the BoardUI area chart card to show actual recording volume.
export function RecordingChart({ data }: { data: { label: string; sessions: number }[] }) {
  const gradient = useId();
  return (
    <Card className="shadow-xs">
      <CardHeader>
        <CardTitle><h2>Sessions recorded</h2></CardTitle>
        <CardDescription>New sessions per day over the last 7 days (UTC).</CardDescription>
      </CardHeader>
      <CardContent className="h-48 min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 5, left: -20, right: 12, bottom: 0 }}>
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--primary)" stopOpacity=".25" />
                <stop offset="100%" stopColor="var(--primary)" stopOpacity=".025" />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
            <YAxis allowDecimals={false} domain={[0, (max: number) => Math.max(max, 1)]} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
            <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12, borderColor: "var(--border)" }} />
            <Area name="Sessions" dataKey="sessions" type="monotone" strokeWidth={2} stroke="var(--primary)" fill={"url(#" + gradient + ")"} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}

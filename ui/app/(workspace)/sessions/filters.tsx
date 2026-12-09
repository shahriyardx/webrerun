import Link from "next/link";
import { Search, SlidersHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SessionFilters } from "@/lib/filters";
import type { Project } from "@/lib/models";

export function Filters({ filters, projects }: { filters: SessionFilters; projects: Project[] }) {
  const fields = [
    { key: "url", label: "Visited URL", placeholder: "/checkout" },
    { key: "log", label: "Console text", placeholder: "Error message" },
    { key: "browser", label: "Browser", placeholder: "Chrome" },
    { key: "os", label: "Operating system", placeholder: "Linux" },
    { key: "min_seconds", label: "Minimum length (sec)", placeholder: "0", type: "number" },
  ] as const;

  return (
    <form action="/sessions" className="rounded-xl border bg-card shadow-xs">
      <div className="grid items-end gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1.6fr_1fr_1fr_auto]">
        <div className="grid gap-1.5">
          <Label htmlFor="project">Project</Label>
          <select id="project" name="project" defaultValue={filters.project} className="input-select">
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="user">User</Label>
          <Input id="user" name="user" placeholder="Name, email, or ID" defaultValue={filters.user} maxLength={512} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="from">From (UTC)</Label>
          <Input id="from" name="from" type="date" defaultValue={filters.from} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="to">Through (UTC)</Label>
          <Input id="to" name="to" type="date" defaultValue={filters.to} />
        </div>
        <Button type="submit"><Search data-icon="inline-start" /> Search</Button>
      </div>
      <details className="border-t px-4" open={fields.some(({ key }) => Boolean(filters[key])) || Boolean(filters.errors || filters.failed) || undefined}>
        <summary className="flex w-fit cursor-pointer items-center gap-2 py-3 text-sm font-semibold text-muted-foreground">
          <SlidersHorizontal className="size-4" aria-hidden /> More filters
        </summary>
        <div className="grid gap-3 pb-4 sm:grid-cols-2 lg:grid-cols-5">
          {fields.map((field) => (
            <div key={field.key} className="grid gap-1.5">
              <Label htmlFor={field.key}>{field.label}</Label>
              <Input id={field.key} name={field.key}
                type={"type" in field ? field.type : "text"} min={field.key === "min_seconds" ? 0 : undefined}
                defaultValue={filters[field.key]} placeholder={field.placeholder} maxLength={512} />
            </div>
          ))}
          <div className="col-span-full flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="errors" value="true" defaultChecked={filters.errors === "true"} /> Has console errors</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="failed" value="true" defaultChecked={filters.failed === "true"} /> Has failed requests</label>
            <Link className="text-sm font-semibold text-primary underline-offset-4 hover:underline" href={"/sessions?project=" + encodeURIComponent(filters.project ?? "")}>Reset filters</Link>
          </div>
        </div>
      </details>
    </form>
  );
}

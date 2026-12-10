"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Bookmark, BookmarkPlus, X } from "lucide-react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { barButton, barMenu, barMenuHeading, barMenuItem } from "./filters";
import { changeSavedSearch } from "./saved-actions";

export type SavedSearch = { id: string; name: string; query: string };

export function SavedSearches({ project, query, searches }: { project: string; query: string; searches: SavedSearch[] }) {
  const [message, action, pending] = useActionState(changeSavedSearch.bind(null, project, query), "");
  const [saving, setSaving] = useState(false);
  return (
    <Popover onOpenChange={(open) => { if (!open) setSaving(false); }}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="icon-sm" aria-label="Saved searches" title="Saved searches" className={cn(barButton, "w-8 px-0")}>
          <Bookmark />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className={cn(barMenu, "grid w-[min(17rem,calc(100vw-2rem))] gap-0.5 p-1.5")}>
        {saving ? (
          <form action={action} className="grid gap-2 p-1.5">
            <p className="text-[13px] font-medium">Save the current search</p>
            <Input name="name" placeholder="Name this search" aria-label="Saved search name" required maxLength={80} autoFocus
              className="h-8 rounded-[8px] px-2.5 text-[13px] md:text-[13px]" />
            <Button type="submit" size="sm" className="h-8 justify-self-end rounded-[8px] px-2.5 text-[13px]" disabled={pending}>Save search</Button>
          </form>
        ) : (
          <>
            <p className={barMenuHeading}>Saved searches</p>
            {searches.map(({ id, name, query }) => (
              <div key={id} className="group/saved flex min-w-0 items-center rounded-[7px] hover:bg-accent dark:hover:bg-[oklch(0.275_0_0)]">
                <Link href={"/sessions?" + query} title={name} className={cn(barMenuItem, "min-w-0 flex-1 hover:bg-transparent dark:hover:bg-transparent")}>
                  <Bookmark /><span className="truncate">{name}</span>
                </Link>
                <form action={action}>
                  <button type="submit" name="remove" value={id} disabled={pending} aria-label={"Remove saved search " + name}
                    className="grid size-[30px] place-items-center rounded-[7px] text-muted-foreground opacity-0 outline-none group-hover/saved:opacity-100 hover:text-destructive focus-visible:text-destructive focus-visible:opacity-100">
                    <X className="size-4" aria-hidden />
                  </button>
                </form>
              </div>
            ))}
            {!searches.length && <p className="px-2 py-1.5 text-[13px] text-muted-foreground">No saved searches yet.</p>}
            <div className="-mx-1.5 my-1.5 h-px bg-border" />
            <button type="button" className={barMenuItem} onClick={() => setSaving(true)}><BookmarkPlus />Save current search…</button>
          </>
        )}
        <p role="status" className="px-2 pt-1 text-[13px] text-muted-foreground empty:hidden">{message}</p>
      </PopoverContent>
    </Popover>
  );
}

"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Bookmark, BookmarkPlus, ChevronDown, Trash2 } from "lucide-react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { menuItem } from "@/components/ui/menu-styles";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { changeSavedSearch } from "./saved-actions";

export type SavedSearch = { id: string; name: string; query: string };

export function SavedSearches({ project, query, searches }: { project: string; query: string; searches: SavedSearch[] }) {
  const [message, action, pending] = useActionState(changeSavedSearch.bind(null, project, query), "");
  const status = <p role="status" className="px-1 pt-1.5 text-[13px] text-muted-foreground empty:hidden">{message}</p>;
  return (
    <div className="flex items-center gap-2">
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="outline">
            <Bookmark data-icon="inline-start" />Saved searches
            {searches.length > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-foreground/9 px-1.5 font-mono text-[11.5px] font-semibold text-foreground">{searches.length}</span>}
            <ChevronDown data-icon="inline-end" className="-mr-1 -ml-0.5 size-[18px]" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="grid w-[min(20rem,calc(100vw-2rem))] gap-0.5 p-1.5">
          {searches.length ? searches.map(({ id, name, query }) => (
            <div key={id} className="group/saved flex min-w-0 items-center gap-1 rounded-xl hover:bg-accent dark:hover:bg-[oklch(0.27_0_0)]">
              <Link href={"/sessions?" + query} title={name} className={cn(menuItem, "min-w-0 flex-1 truncate font-medium hover:bg-transparent focus-visible:bg-accent dark:hover:bg-transparent")}>
                <Bookmark />{name}
              </Link>
              <form action={action}>
                <Button type="submit" variant="ghost" size="icon-sm" name="remove" value={id} disabled={pending}
                  aria-label={"Remove saved search " + name} className="text-muted-foreground hover:text-destructive">
                  <Trash2 />
                </Button>
              </form>
            </div>
          )) : <p className="px-2.5 py-2 text-[13px] text-muted-foreground">No saved searches yet. Save the current filters to reuse them.</p>}
          {status}
        </PopoverContent>
      </Popover>
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="tonal"><BookmarkPlus data-icon="inline-start" />Save search</Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[min(18rem,calc(100vw-2rem))] p-3">
          <form action={action} className="grid gap-2.5">
            <p className="text-[13px] font-medium">Save the current search</p>
            <Input name="name" placeholder="Name this search" aria-label="Saved search name" required maxLength={80} autoFocus />
            <Button type="submit" size="sm" className="justify-self-end" disabled={pending}>Save current filters</Button>
          </form>
          {status}
        </PopoverContent>
      </Popover>
    </div>
  );
}

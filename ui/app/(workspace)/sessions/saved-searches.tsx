import { useState } from "react";
import { Link } from "react-router";
import { Bookmark, BookmarkPlus, X } from "lucide-react";
import { cn } from "cn";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { FieldMessage, invalid, required, useZodForm } from "@/lib/form";
import { api, apiMessage } from "@/lib/http";
import { refresh } from "@/lib/use-api";
import { barButton, barMenu, barMenuHeading, barMenuItem } from "./filters";

export type SavedSearch = { id: string; name: string; query: string };

const saveSchema = z.object({ name: required("Name this search.").max(80, "Use at most 80 characters.") });
const removeSchema = z.object({});

export function SavedSearches({ project, query, searches }: { project: string; query: string; searches: SavedSearch[] }) {
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const save = useZodForm(saveSchema, { name: "" });
  const remove = useZodForm(removeSchema, {});
  const pending = save.formState.isSubmitting || remove.formState.isSubmitting;
  const errors = save.formState.errors;
  const path = "/api/saved-searches/" + encodeURIComponent(project);

  async function change(request: () => Promise<unknown>, done: string) {
    try {
      await request();
      refresh();
      setMessage(done);
      return true;
    } catch (error) {
      setMessage(apiMessage(error));
      return false;
    }
  }
  const submitSave = save.handleSubmit(async ({ name }) => {
    if (await change(() => api(path, { method: "POST", body: JSON.stringify({ name, query }) }), "Search saved.")) save.reset();
  });
  const submitRemove = (id: string) => remove.handleSubmit(async () => {
    await change(() => api(path + "/" + encodeURIComponent(id), { method: "DELETE" }), "Search removed.");
  });
  return (
    <Popover onOpenChange={(open) => { if (!open) setSaving(false); }}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="icon-sm" aria-label="Saved searches" title="Saved searches" className={cn(barButton, "w-8 px-0 max-sm:-order-1 max-sm:size-10 max-sm:rounded-full")}>
          <Bookmark />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className={cn(barMenu, "grid w-[min(17rem,calc(100vw-2rem))] gap-0.5 p-1.5")}>
        {saving ? (
          <form onSubmit={submitSave} noValidate className="grid gap-2 p-1.5">
            <p className="text-[13px] font-medium">Save the current search</p>
            <div>
              <Input id="saved-search-name" placeholder="Name this search" aria-label="Saved search name" autoFocus
                className="h-8 rounded-[8px] px-2.5 text-[13px] md:text-[13px]" {...invalid("saved-search-name", errors.name)} {...save.register("name")} />
              <FieldMessage id="saved-search-name" error={errors.name} />
            </div>
            <Button type="submit" size="sm" className="h-8 justify-self-end rounded-[8px] px-2.5 text-[13px]" disabled={pending}>Save search</Button>
          </form>
        ) : (
          <>
            <p className={barMenuHeading}>Saved searches</p>
            {searches.map(({ id, name, query }) => (
              <div key={id} className="group/saved flex min-w-0 items-center rounded-[7px] hover:bg-accent dark:hover:bg-[oklch(0.275_0_0)]">
                <Link to={"/sessions?" + query} title={name} className={cn(barMenuItem, "min-w-0 flex-1 hover:bg-transparent dark:hover:bg-transparent")}>
                  <Bookmark /><span className="truncate">{name}</span>
                </Link>
                <form onSubmit={submitRemove(id)} noValidate>
                  <button type="submit" disabled={pending} aria-label={"Remove saved search " + name}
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

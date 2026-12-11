import { useState } from "react";
import { Link2, NotebookPen, Pin, Play, Plus, Trash2 } from "lucide-react";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { clock, dateTime } from "@/lib/format";
import { FieldMessage, invalid, required, useZodForm } from "@/lib/form";
import { api, apiMessage } from "@/lib/http";
import { sessionPath } from "@/lib/models";
import { refresh } from "@/lib/use-api";
import { cn } from "@/lib/utils";
import { Avatar } from "./avatar";

const addSchema = z.object({ text: required("Write a note first.").max(2000, "Use at most 2000 characters.") });
const removeSchema = z.object({});

export type ReplayNote = { id: string; offset_ms: number; text: string; author: string; created_at: number };

export function ReplayNotes({ project, sid, notes, canWrite, time, seek, share }: {
  project: string; sid: string; notes: ReplayNote[]; canWrite: boolean;
  time: number; seek: (offset: number) => void; share: (offset: number) => void;
}) {
  const [message, setMessage] = useState("");
  const add = useZodForm(addSchema, { text: "" });
  const remove = useZodForm(removeSchema, {});
  const pending = add.formState.isSubmitting || remove.formState.isSubmitting;
  const errors = add.formState.errors;
  const collection = () => "/api/sessions/" + sessionPath(project, sid) + "/notes";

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
  // The note is pinned at the playback time when it is sent.
  const submitAdd = add.handleSubmit(async ({ text }) => {
    if (await change(() => api(collection(), { method: "POST", body: JSON.stringify({ text, offset_ms: time }) }), "Note added.")) add.reset();
  });
  const submitRemove = (id: string) => remove.handleSubmit(async () => {
    await change(() => api(collection() + "/" + encodeURIComponent(id), { method: "DELETE" }), "Note deleted.");
  });

  return (
    <section aria-label="Replay notes" className={cn("grid overflow-hidden rounded-2xl bg-surface shadow-(--hairline)", canWrite && "xl:grid-cols-[minmax(0,1fr)_384px]")}>
      <div className="min-w-0 px-[22px] pt-5 pb-3.5">
        <div className="mb-2 flex flex-wrap items-center gap-2.5">
          <h2 className="text-base font-semibold tracking-[-0.01em]">Replay notes</h2>
          <Badge variant="secondary" className="bg-surface-high">{notes.length}</Badge>
          <p className="ml-1 text-[13px] text-muted-foreground">Pinned to moments in this recording</p>
        </div>
        {notes.length > 0 ? <ul>
          {notes.map((note) => (
            <li key={note.id} className="group/note grid grid-cols-[74px_minmax(0,1fr)_auto] items-start gap-x-3.5 gap-y-1 border-t border-foreground/7 py-3 first:border-t-0">
              <button type="button" onClick={() => seek(note.offset_ms)} aria-label={"Play from " + clock(note.offset_ms)}
                className="inline-flex h-[26px] items-center gap-[3px] justify-self-start rounded-full bg-primary/12 pr-2.5 pl-1.5 font-mono text-xs font-medium text-primary transition-colors hover:bg-primary/20 focus-visible:outline-2">
                <Play className="size-4 fill-current" aria-hidden />{clock(note.offset_ms)}
              </button>
              <div className="flex min-w-0 items-center gap-2 text-[13px]">
                <Avatar name={note.author} className="size-[22px] text-[10px]" />
                <b className="truncate font-semibold">{note.author}</b>
                <span className="shrink-0 text-muted-foreground">{dateTime(note.created_at)}</span>
              </div>
              <div className="row-span-2 flex gap-0.5 opacity-50 transition-opacity group-hover/note:opacity-100 focus-within:opacity-100">
                <Button type="button" variant="ghost" size="icon-sm" className="replay-tip relative" data-tip={"Copy link at " + clock(note.offset_ms)}
                  aria-label={"Copy replay link at " + clock(note.offset_ms)} onClick={() => share(note.offset_ms)}><Link2 /></Button>
                {canWrite && <form onSubmit={submitRemove(note.id)} noValidate><Button type="submit" variant="ghost" size="icon-sm" className="replay-tip relative" data-tip="Delete note"
                  aria-label="Delete note" disabled={pending}><Trash2 /></Button></form>}
              </div>
              <p className="col-start-2 text-[13.5px] leading-normal wrap-anywhere whitespace-pre-wrap text-foreground/88">{note.text}</p>
            </li>
          ))}
        </ul> : <p className="py-3 text-sm text-muted-foreground">No notes on this recording yet.</p>}
      </div>
      {canWrite && (
        <form onSubmit={submitAdd} noValidate
          className="flex flex-col gap-2.5 border-t border-foreground/7 bg-surface-box px-5 pt-5 pb-[18px] xl:border-t-0 xl:border-l">
          <h3 className="flex items-center gap-2 text-sm font-semibold"><NotebookPen className="size-5 text-primary" aria-hidden />Add a note</h3>
          <div>
            <Textarea id="replay-note" aria-label="Replay note" placeholder="Add a note at the current playback time" rows={3}
              className="min-h-[92px] resize-none rounded-[14px] bg-surface px-3.5 py-3 text-[13.5px] shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_9%,transparent),inset_0_1px_2px_rgb(0_0_0/0.04)] focus-visible:border-transparent focus-visible:shadow-(--quiet-hover) focus-visible:ring-0 md:text-[13.5px] dark:bg-[oklch(0.235_0_0)]"
              {...invalid("replay-note", errors.text)} {...add.register("text")} />
            <FieldMessage id="replay-note" error={errors.text} />
          </div>
          <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
            <Pin className="size-4" aria-hidden />Pinned at <span className="font-mono">{clock(time)}</span>
            <Button type="submit" size="sm" className="ml-auto" disabled={pending}><Plus data-icon="inline-start" />Add note</Button>
          </div>
          {message && <p role="status" className="text-[12.5px] text-muted-foreground">{message}</p>}
        </form>
      )}
    </section>
  );
}

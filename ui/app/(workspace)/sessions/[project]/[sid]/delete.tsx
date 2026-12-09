"use client";

import { useActionState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deleteSession } from "../../actions";

export function DeleteSession({ project, sid, live }: { project: string; sid: string; live: boolean }) {
  const [error, action, pending] = useActionState(async () => deleteSession(project, sid), "");
  return (
    <form action={action} onSubmit={(event) => {
      if (!window.confirm("Delete this recording and its associated activity?")) event.preventDefault();
    }} className="grid gap-1">
      <Button type="submit" variant="destructive" disabled={live || pending} title={live ? "Live sessions cannot be deleted" : undefined}>
        <Trash2 data-icon="inline-start" /> {pending ? "Deleting…" : "Delete session"}
      </Button>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </form>
  );
}

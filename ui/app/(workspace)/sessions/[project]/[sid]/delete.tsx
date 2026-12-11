import { useState } from "react";
import { useNavigate } from "react-router";
import { Trash2 } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { useZodForm } from "@/lib/form";
import { deleteSession } from "../../actions";

const schema = z.object({});

export function DeleteSession({ project, sid, live }: { project: string; sid: string; live: boolean }) {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const form = useZodForm(schema, {});
  const pending = form.formState.isSubmitting;
  const submit = form.handleSubmit(async () => {
    if (!window.confirm("Delete this recording and its associated activity?")) return;
    const message = await deleteSession(project, sid);
    setError(message);
    if (!message) navigate("/sessions?project=" + encodeURIComponent(project));
  });
  return (
    <form onSubmit={submit} noValidate className="relative">
      <Button type="submit" variant="outline" disabled={live || pending} title={live ? "Live sessions cannot be deleted" : "Asks for confirmation first"}
        className="text-destructive max-sm:size-11 max-sm:px-0! hover:text-destructive hover:shadow-[0_0_0_1px_color-mix(in_srgb,var(--destructive)_45%,transparent),0_0_0_4px_color-mix(in_srgb,var(--destructive)_10%,transparent)]">
        <Trash2 className="text-destructive" data-icon="inline-start" /> <span className="max-sm:sr-only">{pending ? "Deleting…" : "Delete session"}</span>
      </Button>
      {error && <p role="alert" className="absolute top-full right-0 mt-1 text-xs whitespace-nowrap text-destructive">{error}</p>}
    </form>
  );
}

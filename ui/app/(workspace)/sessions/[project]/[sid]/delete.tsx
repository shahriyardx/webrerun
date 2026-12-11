import { useActionState } from "react";
import { useNavigate } from "react-router";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deleteSession } from "../../actions";

export function DeleteSession({ project, sid, live }: { project: string; sid: string; live: boolean }) {
  const navigate = useNavigate();
  const [error, action, pending] = useActionState(async () => {
    const message = await deleteSession(project, sid);
    if (!message) navigate("/sessions?project=" + encodeURIComponent(project));
    return message;
  }, "");
  return (
    <form action={action} onSubmit={(event) => {
      if (!window.confirm("Delete this recording and its associated activity?")) event.preventDefault();
    }} className="relative">
      <Button type="submit" variant="outline" disabled={live || pending} title={live ? "Live sessions cannot be deleted" : "Asks for confirmation first"}
        className="text-destructive hover:text-destructive hover:shadow-[0_0_0_1px_color-mix(in_srgb,var(--destructive)_45%,transparent),0_0_0_4px_color-mix(in_srgb,var(--destructive)_10%,transparent)]">
        <Trash2 className="text-destructive" data-icon="inline-start" /> {pending ? "Deleting…" : "Delete session"}
      </Button>
      {error && <p role="alert" className="absolute top-full right-0 mt-1 text-xs whitespace-nowrap text-destructive">{error}</p>}
    </form>
  );
}

import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { CircleAlert, CircleCheck, Eye, PencilLine, ShieldAlert, Trash2, type LucideIcon } from "lucide-react";

import { AuthCard, authButton } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { api, apiMessage } from "@/lib/http";
import { cn } from "@/lib/utils";

type Scope = "read" | "change" | "delete";

const choices: { scope: Scope; icon: LucideIcon; title: string; text: string }[] = [
  { scope: "read", icon: Eye, title: "Read", text: "Sessions, replays as text, errors, logs, requests and stats. Always on." },
  { scope: "change", icon: PencilLine, title: "Change", text: "Resolve or ignore issues, add replay notes, edit projects, settings and roles." },
  { scope: "delete", icon: Trash2, title: "Delete", text: "Delete sessions, notes, projects, members and end-user data. The tool asks you before each delete." },
];

/**
 * The OAuth approval screen for AI tools that connect over MCP. The tool sends
 * the browser here; Allow or Deny sends it back to the tool's own address.
 */
export default function ConnectPage() {
  const [params] = useSearchParams();
  const clientID = params.get("client_id") ?? "";
  const redirectURI = params.get("redirect_uri") ?? "";
  const [tool, setTool] = useState<{ name: string; redirect_host: string; local: boolean } | null>(null);
  const [email, setEmail] = useState("");
  const unsupported = params.get("response_type") !== "code";
  const [failure, setError] = useState("");
  const error = unsupported ? "This AI tool sent a sign-in request WebRerun does not support." : failure;
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<"allowed" | "denied" | "">("");
  const [scopes, setScopes] = useState<Set<Scope>>(new Set(["read", "change", "delete"]));

  useEffect(() => {
    if (unsupported) return;
    const query = new URLSearchParams({ client_id: clientID, redirect_uri: redirectURI });
    Promise.all([
      api<{ name: string; redirect_host: string; local: boolean }>("/api/oauth/client?" + query),
      api<{ traits: { email: string } }>("/api/me"),
    ]).then(([client, me]) => { setTool(client); setEmail(me.traits.email); }, (cause) => setError(apiMessage(cause)));
  }, [unsupported, clientID, redirectURI]);

  async function answer(allow: boolean) {
    setPending(true);
    setError("");
    try {
      const { redirect } = await api<{ redirect: string }>("/api/oauth/approve", {
        method: "POST",
        body: JSON.stringify({
          client_id: clientID, redirect_uri: redirectURI, state: params.get("state") ?? "",
          code_challenge: params.get("code_challenge") ?? "", code_challenge_method: params.get("code_challenge_method") ?? "",
          scopes: [...scopes], allow,
        }),
      });
      // The tool often takes the answer in its own app (claude.ai hands it to
      // Claude), so this tab may stay open: say it is done instead of spinning.
      setDone(allow ? "allowed" : "denied");
      window.location.assign(redirect);
    } catch (cause) {
      setError(apiMessage(cause));
      setPending(false);
    }
  }

  function toggle(scope: Scope, on: boolean) {
    setScopes((current) => {
      const next = new Set(current);
      if (on) next.add(scope);
      else next.delete(scope);
      return next;
    });
  }

  if (done && tool) {
    return (
      <AuthCard title={done === "allowed" ? "Connected" : "Not connected"}
        description={done === "allowed" ? <>Go back to <b className="font-medium text-foreground">{tool.name}</b>. You can close this tab.</> : "You denied access. You can close this tab."}>
        <p role="status" className="flex items-center gap-2 rounded-control bg-surface-box px-3 py-2.5 text-[13px] text-muted-foreground">
          <CircleCheck className={cn("size-4 shrink-0", done === "allowed" && "text-success")} aria-hidden />
          {done === "allowed" ? "Disconnect it any time on your Account page." : "Nothing was shared."}
        </p>
      </AuthCard>
    );
  }
  if (error && !tool) {
    return (
      <AuthCard title="Can't connect" description="Start the connection again from your AI tool.">
        <p role="alert" className="flex items-center gap-2 rounded-control bg-destructive/10 px-3 py-2.5 text-[13px] text-destructive">
          <CircleAlert className="size-4 shrink-0" aria-hidden />{error}
        </p>
      </AuthCard>
    );
  }
  if (!tool) return <AuthCard title="Connect an AI tool"><p role="status" className="text-[13px] text-muted-foreground">Loading…</p></AuthCard>;

  return (
    <AuthCard
      title={"Connect " + tool.name}
      description={<><b className="font-medium text-foreground">{tool.name}</b> wants to use WebRerun as <b className="font-medium text-foreground">{email}</b>. It can do only what your role allows.</>}
      note={<>After you allow, you go back to {tool.redirect_host}. Disconnect it any time on your Account page.</>}
    >
      <p className={cn("flex items-start gap-2 rounded-control px-3 py-2.5 text-[12.5px]", tool.local ? "bg-surface-box text-muted-foreground" : "bg-amber-400/10 text-amber-700 dark:text-amber-300")}>
        <ShieldAlert className="mt-px size-4 shrink-0" aria-hidden />
        <span>
          Access goes to <b className="font-mono font-medium">{tool.redirect_host}</b>.{" "}
          {tool.local ? "That is a tool on this computer." : "Allow only if you just started this from " + tool.name + " yourself. A tool picks its own name, so a link from someone else may not be what it says."}
        </span>
      </p>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-[13px] font-medium">Let it:</legend>
        {choices.map(({ scope, icon: Icon, title, text }) => (
          <label key={scope} htmlFor={"scope-" + scope}
            className={cn("flex cursor-pointer items-start gap-3 rounded-control px-3 py-2.5 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_9%,transparent)]",
              scope === "read" && "cursor-default")}>
            <Checkbox id={"scope-" + scope} className="mt-0.5" checked={scopes.has(scope)} disabled={scope === "read" || pending}
              onCheckedChange={(on) => toggle(scope, on === true)} />
            <span className="grid gap-0.5">
              <span className="flex items-center gap-1.5 text-[13.5px] font-medium">
                <Icon className={cn("size-[15px]", scope === "delete" ? "text-destructive" : "text-muted-foreground")} aria-hidden />{title}
              </span>
              <span className="text-[12.5px] text-muted-foreground">{text}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {error && (
        <p role="alert" className="flex items-center gap-2 rounded-control bg-destructive/10 px-3 py-2.5 text-[13px] text-destructive">
          <CircleAlert className="size-4 shrink-0" aria-hidden />{error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={pending} className={authButton} onClick={() => void answer(false)}>Deny</Button>
        <Button type="button" disabled={pending} className={authButton} onClick={() => void answer(true)}>Allow</Button>
      </div>
    </AuthCard>
  );
}

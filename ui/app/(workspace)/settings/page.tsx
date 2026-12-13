import { useState } from "react";
import type { FieldError } from "react-hook-form";
import { z } from "zod";
import { Bot, CircleAlert, CircleCheck, Copy, Fingerprint, Info, Lock, LogOut, MonitorSmartphone, Plus, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

import { PasswordInput } from "@/components/password-input";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { IconTile } from "@/components/ui/icon-tile";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldMessage, invalid, password, useZodForm } from "@/lib/form";
import { api, ApiError, apiMessage } from "@/lib/http";
import { roleLabels } from "@/lib/models";
import { addPasskey, canAddPasskey, passkeyError, type Passkey } from "@/lib/passkey";
import { refresh, useApi } from "@/lib/use-api";
import { useWorkspace } from "../workspace";

// Account page from docs/mockups/18-sign-in-and-passkeys.html, frame C.
const LINE = "border-t border-foreground/7";
const BTN = "h-8 rounded-control px-3 text-[13px]";
const FIELD = "h-9 rounded-control px-3 text-[13.5px] md:text-[13.5px]";
const BAD = "text-destructive hover:bg-destructive/10 hover:text-destructive";
const added = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

type Result = { ok?: string; error?: string };
type AddResult = Result & { again?: boolean };

export default function AccountPage() {
  const { user } = useWorkspace();
  return (
    <div className="mx-auto grid w-full max-w-[860px]">
      <header className="mt-2 mb-5">
        <h1 className="text-2xl leading-[1.1] font-semibold tracking-[-0.02em]">Account</h1>
        <p className="mt-1 text-[13.5px] text-muted-foreground">
          Signed in as <b className="font-medium text-foreground">{user.traits.email}</b> · {roleLabels[user.role]}
        </p>
      </header>
      <div className="grid gap-4">
        <PasswordCard />
        <PasskeysCard />
        <ConnectionsCard />
        <SignOutCard />
      </div>
    </div>
  );
}

const passwordSchema = z.object({
  current: z.string().min(1, "Enter your current password."),
  password,
});

function PasswordCard() {
  const [status, setStatus] = useState<Result>({});
  const form = useZodForm(passwordSchema, { current: "", password: "" });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async (values) => {
    setStatus({});
    try {
      await api("/api/me/password", { method: "PUT", body: JSON.stringify(values) });
      form.reset();
      setStatus({ ok: "Password changed. Other devices are signed out." });
    } catch (error) {
      const message = apiMessage(error);
      // A wrong current password belongs under that field; anything else goes in the footer.
      if (error instanceof ApiError && error.status === 401) form.setError("current", { message: "Current password is wrong." }, { shouldFocus: true });
      else setStatus({ error: message });
    }
  });
  return (
    <form onSubmit={submit} noValidate>
      <SettingsCard icon={Lock} title="Password" description="Change the password you sign in with.">
        <Row title="Change password" description="Enter your current password, then the new one. Use 8 to 72 characters.">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="account-current" label="Current password" error={errors.current}>
              <PasswordInput id="account-current" autoComplete="current-password" className={FIELD} {...invalid("account-current", errors.current)} {...form.register("current")} />
            </Field>
            <Field id="account-password" label="New password" error={errors.password}>
              <PasswordInput id="account-password" autoComplete="new-password" className={FIELD} {...invalid("account-password", errors.password)} {...form.register("password")} />
            </Field>
          </div>
        </Row>
        <Footer status={status} icon={Info} note="Other devices are signed out when it changes.">
          <Button type="submit" size="sm" className={BTN} disabled={isSubmitting}>{isSubmitting ? "Saving…" : "Change password"}</Button>
        </Footer>
      </SettingsCard>
    </form>
  );
}

const passkeySchema = z.object({
  name: z.string().trim().min(1, "Give the passkey a name.").max(64, "Use at most 64 characters."),
});

function PasskeysCard() {
  const passkeys = useApi<Passkey[]>("/api/me/passkeys");
  const [supported] = useState(canAddPasskey);
  const [removing, setRemoving] = useState("");
  const [state, setState] = useState<AddResult>({});
  const form = useZodForm(passkeySchema, { name: "" });
  const { errors, isSubmitting: pending } = form.formState;
  const submit = form.handleSubmit(async ({ name }) => {
    setState({});
    try {
      const passkey = await addPasskey(name);
      refresh();
      form.reset();
      setState({ ok: "Passkey “" + passkey.name + "” added." });
    } catch (error) {
      // The server asks for a recent sign-in before a new passkey can be added.
      setState({ error: passkeyError(error), again: error instanceof ApiError && error.status === 401 });
    }
  });
  const [removeError, setRemoveError] = useState("");

  async function remove(passkey: Passkey) {
    if (!window.confirm(`Remove “${passkey.name}”? You can no longer sign in with it.`)) return;
    setRemoving(passkey.id);
    setRemoveError("");
    try {
      await api("/api/me/passkeys/" + encodeURIComponent(passkey.id), { method: "DELETE" });
      refresh();
    } catch (error) {
      setRemoveError(apiMessage(error));
    }
    setRemoving("");
  }

  const list = passkeys.data ?? [];
  return (
    <form onSubmit={submit} noValidate>
      <SettingsCard icon={Fingerprint} title="Passkeys" description="Sign in with your fingerprint, face, or device PIN instead of a password.">
        <Row title="Your passkeys" description="Stored on your device or in your password manager.">
          {passkeys.error ? <Message error={passkeys.error.message} /> : passkeys.loading ? (
            <div role="status" aria-label="Loading passkeys" className="grid gap-2">
              {[0, 1].map((i) => <Skeleton key={i} className="h-11 w-full rounded-item" />)}
            </div>
          ) : list.length ? (
            <ul aria-label="Your passkeys" className="overflow-hidden rounded-menu shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_9%,transparent)]">
              {list.map((passkey) => (
                <li key={passkey.id} className={cn(LINE, "flex items-center gap-3 py-[9px] pr-2 pl-3.5 first:border-t-0")}>
                  <Fingerprint className="size-[19px] shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0">
                    <b className="block truncate text-[13.5px] font-medium">{passkey.name || "Unnamed passkey"}</b>
                    {!isNaN(Date.parse(passkey.created_at)) && (
                      <small className="text-xs text-muted-foreground">Added {added.format(new Date(passkey.created_at))}</small>
                    )}
                  </div>
                  <Button type="button" variant="ghost" size="sm" className={cn(BTN, BAD, "ml-auto")} disabled={removing === passkey.id}
                    aria-label={"Remove " + (passkey.name || "Unnamed passkey")} onClick={() => void remove(passkey)}>Remove</Button>
                </li>
              ))}
            </ul>
          ) : <p className="flex min-h-8 items-center text-[13px] text-muted-foreground">No passkeys yet.</p>}
          {removeError && <Message error={removeError} />}
          {supported ? (
            <Field id="passkey-name" label="Name for the new passkey" error={errors.name}>
              <Input id="passkey-name" placeholder="e.g. Work laptop" autoComplete="off" className={FIELD} {...invalid("passkey-name", errors.name)} {...form.register("name")} />
            </Field>
          ) : (
            <p className="flex items-center gap-2 rounded-control bg-tonal px-3 py-2 text-[13px] text-tonal-foreground">
              <Info className="size-4 shrink-0" aria-hidden />This browser cannot create passkeys. Use a recent Chrome, Edge, Firefox or Safari.
            </p>
          )}
          {state.again && (
            <p role="alert" className="flex items-center gap-2 rounded-control bg-destructive/10 py-1.5 pr-1.5 pl-3 text-[13px] text-destructive">
              <CircleAlert className="size-4 shrink-0" aria-hidden />{state.error}
              <Button type="button" variant="outline" size="sm" className={cn(BTN, "ml-auto")} onClick={() => void signOut("/auth/logout")}>Sign in again</Button>
            </p>
          )}
        </Row>
        {supported && (
          <Footer status={state.again ? {} : state} icon={Info} note="Your browser will ask where to save the new passkey.">
            <Button type="submit" size="sm" className={BTN} disabled={pending}><Plus />{pending ? "Waiting for the browser…" : "Add passkey"}</Button>
          </Footer>
        )}
      </SettingsCard>
    </form>
  );
}

function SignOutCard() {
  const [pending, setPending] = useState(false);
  return (
    <SettingsCard icon={MonitorSmartphone} title="Sessions" description="Where you are signed in.">
      <Row title="Sign out everywhere" description="Ends every sign-in for this account, on every device, including this one.">
        <p className="text-[13px] text-muted-foreground">Use this if you lost a device or signed in on a shared computer.</p>
      </Row>
      <Footer status={{}} icon={LogOut} note="You will sign in again after this.">
        <Button type="button" variant="outline" size="sm" className={cn(BTN, "text-destructive hover:text-destructive")} disabled={pending}
          onClick={() => {
            if (!window.confirm("Sign out on every device, including this one?")) return;
            setPending(true);
            void signOut("/auth/logout-everywhere");
          }}>Sign out everywhere</Button>
      </Footer>
    </SettingsCard>
  );
}

async function signOut(path: string) {
  // The cookie is gone even if the answer is lost; the login page starts fresh either way.
  await api(path, { method: "POST" }).catch(() => undefined);
  location.assign("/login");
}

// ---- Building blocks (same look as docs/mockups/12-account.html) ----

type Connection = { id: string; name: string; scopes: string[]; created_at: string; last_used: string };

const scopeNames: Record<string, string> = { read: "Read", change: "Change", delete: "Delete" };
const used = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** AI tools connected over MCP (OAuth). Each one can be cut off here. */
function ConnectionsCard() {
  const connections = useApi<Connection[]>("/api/me/connections");
  const [removing, setRemoving] = useState("");
  const [removeError, setRemoveError] = useState("");
  const [copied, setCopied] = useState(false);
  const command = "claude mcp add --transport http webrerun " + location.origin + "/mcp";

  async function disconnect(connection: Connection) {
    if (!window.confirm(`Disconnect “${connection.name}”? It can no longer use your account.`)) return;
    setRemoving(connection.id);
    setRemoveError("");
    try {
      await api("/api/me/connections/" + encodeURIComponent(connection.id), { method: "DELETE" });
      refresh();
    } catch (error) {
      setRemoveError(apiMessage(error));
    }
    setRemoving("");
  }

  const list = connections.data ?? [];
  return (
    <SettingsCard icon={Bot} title="AI tools" description="Let Claude Code and other MCP tools read recordings and debug errors as you.">
      <Row title="Connect a tool" description="Add this server address to the tool. It opens WebRerun to ask for your OK.">
        <div className="flex min-w-0 items-center gap-2 rounded-control bg-surface-box py-1 pr-1 pl-3 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_9%,transparent)]">
          <code className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{command}</code>
          <Button type="button" variant="ghost" size="sm" className={BTN} aria-label="Copy command"
            onClick={() => { void navigator.clipboard?.writeText(command); setCopied(true); }}>
            <Copy />{copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </Row>
      <Row title="Connected tools" description="Each tool can do only what your role and its ticked boxes allow.">
        {connections.error ? <Message error={connections.error.message} /> : connections.loading ? (
          <div role="status" aria-label="Loading AI tools" className="grid gap-2">
            {[0, 1].map((i) => <Skeleton key={i} className="h-11 w-full rounded-item" />)}
          </div>
        ) : list.length ? (
          <ul aria-label="Connected AI tools" className="overflow-hidden rounded-menu shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_9%,transparent)]">
            {list.map((connection) => (
              <li key={connection.id} className={cn(LINE, "flex items-center gap-3 py-[9px] pr-2 pl-3.5 first:border-t-0")}>
                <Bot className="size-[19px] shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0">
                  <b className="block truncate text-[13.5px] font-medium">{connection.name}</b>
                  <small className="text-xs text-muted-foreground">
                    {connection.scopes.map((s) => scopeNames[s] ?? s).join(", ")}
                    {!isNaN(Date.parse(connection.last_used)) && " · used " + used.format(new Date(connection.last_used))}
                  </small>
                </div>
                <Button type="button" variant="ghost" size="sm" className={cn(BTN, BAD, "ml-auto")} disabled={removing === connection.id}
                  aria-label={"Disconnect " + connection.name} onClick={() => void disconnect(connection)}>Disconnect</Button>
              </li>
            ))}
          </ul>
        ) : <p className="flex min-h-8 items-center text-[13px] text-muted-foreground">No AI tools connected.</p>}
        {removeError && <Message error={removeError} />}
      </Row>
    </SettingsCard>
  );
}

function SettingsCard({ icon: Icon, title, description, children }: {
  icon: LucideIcon; title: string; description: string; children: React.ReactNode;
}) {
  return (
    <Card className="gap-0 py-0">
      <div className="flex items-center gap-3 px-5 py-4">
        <IconTile className="[&_svg]:size-[18px]"><Icon /></IconTile>
        <div>
          <h2 className="text-[15px] font-semibold tracking-[-0.005em]">{title}</h2>
          <p className="text-[13px] text-muted-foreground">{description}</p>
        </div>
      </div>
      {children}
    </Card>
  );
}

function Row({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <div className={cn(LINE, "grid gap-3 px-5 py-[18px] md:grid-cols-[220px_minmax(0,1fr)] md:gap-8")}>
      <div>
        <h3 className="text-[13.5px] font-semibold">{title}</h3>
        <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>
      </div>
      <div className="grid min-w-0 content-start gap-3">{children}</div>
    </div>
  );
}

function Field({ id, label, error, children }: { id: string; label: string; error?: FieldError; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <Label htmlFor={id} className="mb-1.5 text-[12.5px]">{label}</Label>
      {children}
      <FieldMessage id={id} error={error} />
    </div>
  );
}

/** Card footer: the last result (or a note) on the left, the main button on the right. */
function Footer({ status, icon: Icon, note, children }: { status: Result; icon: LucideIcon; note: string; children: React.ReactNode }) {
  return (
    <div className={cn(LINE, "flex items-center gap-2 bg-surface-box py-2.5 pr-3 pl-5 text-[12.5px] text-muted-foreground")}>
      {status.error ? <Message error={status.error} /> : status.ok ? (
        <p role="status" className="flex items-center gap-1.5 font-medium text-success"><CircleCheck className="size-4 shrink-0" />{status.ok}</p>
      ) : <><Icon className="size-4 shrink-0" />{note}</>}
      <div className="ml-auto flex shrink-0 gap-2">{children}</div>
    </div>
  );
}

function Message({ error }: { error: string }) {
  return <p role="alert" className="flex items-center gap-1.5 font-medium text-[12.5px] text-destructive"><CircleAlert className="size-4 shrink-0" />{error}</p>;
}

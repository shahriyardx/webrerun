import { Check, CircleAlert, CircleCheck, Clock, Fingerprint, Info, Key, Lock, Mail, MailCheck, Plus, RectangleEllipsis,
  ShieldCheck, Smartphone, TriangleAlert, User, type LucideIcon } from "lucide-react";
import { cn } from "cn";

import { FlowForm, NodeField, nodeLabel, nodeValue } from "@/components/auth/flow-form";
import type { UiContainer, UiNode, UiText } from "@/components/auth/kratos-types";
import { TriggerButton } from "@/components/auth/trigger";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconTile } from "@/components/ui/icon-tile";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmButton, CopyButton, Disclosure, DownloadButton, PasswordInput } from "./account-parts";
import { BTN } from "./styles";

const KNOWN = new Set(["default", "profile", "password", "totp", "lookup_secret", "webauthn", "passkey"]);
const LINE = "border-t border-foreground/7";

/**
 * The nodes of one Kratos group. Cards `take` the nodes they draw by name; whatever is
 * left (`rest`) is drawn with the generic NodeField, so no node is ever dropped.
 */
function nodesOf(ui: UiContainer, group: string) {
  const nodes = ui.nodes.filter((n) => n.group === group && n.type !== "script");
  const used = new Set<UiNode>();
  // Inputs carry a name; text and img nodes (the TOTP QR and key, backup codes) only an id.
  const takeAll = (name: string) => nodes.filter((n) => (n.attributes.name ?? n.attributes.id) === name && !used.has(n))
    .map((n) => (used.add(n), n));
  return {
    take: (name: string): UiNode | undefined => takeAll(name)[0],
    takeAll,
    rest: () => nodes.filter((n) => !used.has(n)),
    hasError: nodes.some((n) => n.messages.some((m) => m.type === "error")),
  };
}

export function AccountSettings({ ui }: { ui: UiContainer }) {
  const groups = new Set(ui.nodes.map((n) => n.group));
  const twoStep = ["totp", "lookup_secret", "webauthn"].filter((g) => groups.has(g));
  return (
    <div className="grid w-full max-w-[860px]">
      <header className="mt-2 mb-5">
        <h1 className="text-2xl leading-[1.1] font-semibold tracking-[-0.02em]">Account</h1>
        <p className="mt-1 text-[13.5px] text-muted-foreground">Your sign-in email, password, and second steps.</p>
      </header>
      <div className="grid gap-4">
        {ui.messages?.map((m) => <Notice key={m.id + m.text} message={m} />)}
        {groups.has("profile") && <ProfileCard ui={ui} />}
        {groups.has("password") && <PasswordCard ui={ui} />}
        {twoStep.length > 0 && (
          <SettingsCard icon={ShieldCheck} title="Two-step sign-in" description="After your password, ask for a second step.">
            {groups.has("totp") && <TotpRow ui={ui} />}
            {groups.has("lookup_secret") && <BackupCodesRow ui={ui} />}
            {groups.has("webauthn") && <SecurityKeysRow ui={ui} />}
          </SettingsCard>
        )}
        {groups.has("passkey") && <PasskeysCard ui={ui} />}
        {[...groups].filter((g) => !KNOWN.has(g)).map((g) => (
          <SettingsCard key={g} icon={Key} title={g} description="">
            <div className={cn(LINE, "px-5 py-[18px]")}><FlowForm ui={ui} groups={[g]} showMessages={false} /></div>
          </SettingsCard>
        ))}
      </div>
    </div>
  );
}

function ProfileCard({ ui }: { ui: UiContainer }) {
  const g = nodesOf(ui, "profile");
  const email = g.take("traits.email");
  const submit = g.take("method");
  return (
    <KratosForm ui={ui}>
      <SettingsCard icon={User} title="Profile" description="The email address you sign in with.">
        <Row title="Email address" description="Changing it may require verifying the new address before you can sign in with it.">
          {email && <TextField node={email} icon={Mail} />}
          <Rest nodes={g.rest()} />
        </Row>
        <Footer icon={MailCheck} note="We may send a verification link to the new address.">
          {submit && <Submit node={submit}>Save email</Submit>}
        </Footer>
      </SettingsCard>
    </KratosForm>
  );
}

function PasswordCard({ ui }: { ui: UiContainer }) {
  const g = nodesOf(ui, "password");
  const password = g.take("password");
  const submit = g.take("method");
  return (
    <KratosForm ui={ui}>
      <SettingsCard icon={Lock} title="Password" description="Set a new password for signing in.">
        <Row title="New password" description="Passwords that appear in known data breaches are rejected.">
          {password && <TextField node={password} icon={Key} label="New password" placeholder="Enter a new password"
            hint="At least 8 characters" />}
          <Rest nodes={g.rest()} />
        </Row>
        <Footer icon={Clock} note="If you signed in a while ago, you’ll be asked to sign in again first.">
          {submit && <Submit node={submit}>Change password</Submit>}
        </Footer>
      </SettingsCard>
    </KratosForm>
  );
}

function TotpRow({ ui }: { ui: UiContainer }) {
  const g = nodesOf(ui, "totp");
  const unlink = g.take("totp_unlink");
  const qr = g.take("totp_qr");
  const secret = g.take("totp_secret_key")?.attributes.text?.text;
  const code = g.take("totp_code");
  const submit = g.take("method");
  return (
    <KratosForm ui={ui}>
      <Row icon={Smartphone} title="Authenticator app" description="A 6-digit code from an app like 1Password, Google Authenticator, or Authy.">
        {unlink ? (
          <div className="flex min-h-8 items-center gap-2.5">
            <On /><span className="text-[12.5px] text-muted-foreground">Sign-in asks for a code from your app.</span>
            <div className="ml-auto"><ConfirmButton ask="Turn off the authenticator app?" name={unlink.attributes.name}
              value={nodeValue(unlink)} disabled={unlink.attributes.disabled}>Turn off</ConfirmButton></div>
          </div>
        ) : (
          <Disclosure id="totp-setup" status={<NotSetUp />} label="Set up" defaultOpen={g.hasError}
            note="Your app will show a new code every 30 seconds."
            actions={submit && <Submit node={submit}>Verify and turn on</Submit>}>
            <div className="grid gap-5 sm:grid-cols-[132px_minmax(0,1fr)]">
              {qr?.attributes.src && (
                // eslint-disable-next-line @next/next/no-img-element -- Kratos sends the QR code as a data URI
                <img src={qr.attributes.src} alt={nodeLabel(qr) || "QR code"}
                  className="size-[132px] rounded-md bg-white p-2 shadow-[0_0_0_1px_rgb(0_0_0/0.1)]" />
              )}
              <div className="grid content-start gap-3.5">
                <div>
                  <span className="mb-1.5 block text-[12.5px] font-medium">1. Scan the QR code with your app</span>
                  <p className="text-[12.5px] text-muted-foreground">Can’t scan it? Enter this key instead.</p>
                </div>
                {secret && (
                  <div className="flex gap-2">
                    <div className="flex h-9 min-w-0 flex-1 items-center rounded-md bg-surface px-3 font-mono text-[13px] tracking-[0.06em] break-all select-all shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_7%,transparent)]">
                      {secret.replace(/(.{4})(?=.)/g, "$1 ")}
                    </div>
                    <CopyButton text={secret} className="h-9" />
                  </div>
                )}
                {code && <TextField node={code} label="2. Enter the 6-digit code" inputMode="numeric"
                  inputClassName="w-[168px] bg-surface font-mono text-[15px] tracking-[0.35em] md:text-[15px]" />}
              </div>
            </div>
          </Disclosure>
        )}
        <Errors nodes={[unlink, submit]} />
        <Rest nodes={g.rest()} />
      </Row>
    </KratosForm>
  );
}

const USED = 1050014; // Kratos: "Secret was used at ..."

function BackupCodesRow({ ui }: { ui: UiContainer }) {
  const g = nodesOf(ui, "lookup_secret");
  const codesNode = g.take("lookup_secret_codes");
  const confirm = g.take("lookup_secret_confirm");
  const reveal = g.take("lookup_secret_reveal");
  const regenerate = g.take("lookup_secret_regenerate");
  const disable = g.take("lookup_secret_disable");
  const on = Boolean(reveal || disable);
  const codes = (codesNode?.attributes.text?.context?.secrets ?? []).map((s) => ({
    text: s.text, used: s.id === USED || Boolean(s.context?.used_at),
  }));
  const fresh = codes.filter((c) => !c.used).map((c) => c.text).join("\n");
  const rows = Math.ceil(codes.length / 2);
  return (
    <KratosForm ui={ui}>
      <Row icon={RectangleEllipsis} title="Backup codes" description="One-time codes for when you can’t use your app or security key.">
        <div className="flex min-h-8 items-center gap-2.5">
          {on ? <On /> : <NotSetUp />}
          <div className="ml-auto flex gap-1.5">
            {reveal && <Submit node={reveal} variant="outline">Show codes</Submit>}
            {regenerate && <Submit node={regenerate} variant="outline">{on ? "New codes" : "Generate codes"}</Submit>}
            {disable && <ConfirmButton ask="Turn off backup codes?" name={disable.attributes.name} value={nodeValue(disable)}
              disabled={disable.attributes.disabled}>Turn off</ConfirmButton>}
          </div>
        </div>
        {codes.length > 0 && (
          <div className="rounded-lg bg-surface-box shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)]">
            <div className="p-4">
              <p className="mb-3 flex items-center gap-2 rounded-md bg-warning/14 px-3 py-2 text-[13px]">
                <TriangleAlert className="size-[17px] text-warning" />Each code works once. Store them somewhere safe.
              </p>
              <div className="mb-2 flex items-center gap-1.5">
                <span className="text-[12.5px] font-medium">Your {codes.length} codes</span>
                <div className="ml-auto flex gap-1.5">
                  <CopyButton text={fresh}>Copy all</CopyButton>
                  <DownloadButton text={fresh} filename="webrerun-backup-codes.txt" />
                </div>
              </div>
              <ol className="grid grid-flow-col grid-cols-2 gap-x-6 gap-y-1.5 rounded-md bg-surface px-[18px] py-3.5 font-mono text-[13.5px] leading-[1.6] tracking-[0.04em] shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)]"
                style={{ gridTemplateRows: `repeat(${rows}, auto)` }}>
                {codes.map((c, i) => (
                  <li key={i} className={cn("flex gap-3", c.used && "text-muted-foreground line-through")}>
                    <i className="w-4 text-right text-muted-foreground not-italic">{i + 1}</i>{c.used ? "used" : c.text}
                  </li>
                ))}
              </ol>
            </div>
            {confirm && (
              <div data-slot="panel-footer" className={cn(LINE, "flex items-center gap-2 py-2 pr-2 pl-4 text-[12.5px] text-muted-foreground")}>
                Codes only work after you save them.
                <div className="ml-auto"><Submit node={confirm}>Save codes</Submit></div>
              </div>
            )}
          </div>
        )}
        <Errors nodes={[confirm, reveal, regenerate, disable]} />
        <Rest nodes={g.rest()} />
      </Row>
    </KratosForm>
  );
}

function SecurityKeysRow({ ui }: { ui: UiContainer }) {
  const g = nodesOf(ui, "webauthn");
  const keys = g.takeAll("webauthn_remove");
  const name = g.take("webauthn_register_displayname");
  const trigger = g.take("webauthn_register_trigger");
  return (
    <KratosForm ui={ui}>
      <Row icon={Key} title="Security keys" description="A hardware key, like a YubiKey, that you tap after entering your password.">
        <div className="flex min-h-8 items-center">{keys.length ? <On /> : <NotSetUp />}</div>
        <CredentialList nodes={keys} icon={Key} />
        <div className="flex items-end gap-2">
          {name && <TextField node={name} label="Name for the new key" placeholder="e.g. Office YubiKey" className="flex-1" />}
          {trigger && <Trigger node={trigger} variant="outline" className="h-9">Add security key</Trigger>}
        </div>
        <Errors nodes={[trigger, ...keys]} />
        <Rest nodes={g.rest()} />
      </Row>
    </KratosForm>
  );
}

function PasskeysCard({ ui }: { ui: UiContainer }) {
  const g = nodesOf(ui, "passkey");
  const keys = g.takeAll("passkey_remove");
  const trigger = g.take("passkey_register_trigger");
  return (
    <KratosForm ui={ui}>
      <SettingsCard icon={Fingerprint} title="Passkeys" description="Sign in with your fingerprint, face, or device PIN instead of a password.">
        <Row title="Your passkeys" description="Stored on your device or in your password manager.">
          {keys.length ? <CredentialList nodes={keys} icon={Fingerprint} /> :
            <p className="flex min-h-8 items-center text-[13px] text-muted-foreground">No passkeys yet.</p>}
          <Errors nodes={[trigger, ...keys]} />
          <Rest nodes={g.rest()} />
        </Row>
        <Footer icon={Info} note="Your browser will ask where to save the new passkey.">
          {trigger && <Trigger node={trigger} variant="default">Add passkey</Trigger>}
        </Footer>
      </SettingsCard>
    </KratosForm>
  );
}

// ---- Building blocks ----

/** A Kratos form: posts to the flow's action with the CSRF token and the hidden "default" nodes. */
function KratosForm({ ui, children }: { ui: UiContainer; children: React.ReactNode }) {
  return (
    <form action={ui.action} method={ui.method}>
      {ui.nodes.filter((n) => n.group === "default" && n.attributes.type === "hidden")
        .map((n, i) => <NodeField key={i} node={n} primary={false} />)}
      {children}
    </form>
  );
}

function SettingsCard({ icon: Icon, title, description, children }: {
  icon: LucideIcon; title: string; description: string; children: React.ReactNode;
}) {
  return (
    <Card className="gap-0 rounded-[12px] py-0">
      <div className="flex items-center gap-3 px-5 py-4">
        <IconTile className="rounded-md [&_svg]:size-[18px]"><Icon /></IconTile>
        <div>
          <h2 className="text-[15px] font-semibold tracking-[-0.005em]">{title}</h2>
          {description && <p className="text-[13px] text-muted-foreground">{description}</p>}
        </div>
      </div>
      {children}
    </Card>
  );
}

function Row({ icon: Icon, title, description, children }: {
  icon?: LucideIcon; title: string; description: string; children: React.ReactNode;
}) {
  return (
    <div className={cn(LINE, "grid gap-3 px-5 py-[18px] md:grid-cols-[220px_minmax(0,1fr)] md:gap-8")}>
      <div>
        <h3 className="flex items-center gap-2 text-[13.5px] font-semibold">
          {Icon && <Icon className="size-[17px] text-muted-foreground" />}{title}
        </h3>
        <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>
      </div>
      <div className="grid min-w-0 content-start gap-3">{children}</div>
    </div>
  );
}

function Footer({ icon: Icon, note, children }: { icon: LucideIcon; note: string; children: React.ReactNode }) {
  return (
    <div data-slot="card-footer" className={cn(LINE, "flex items-center gap-2 bg-surface-box py-2.5 pr-3 pl-5 text-[12.5px] text-muted-foreground")}>
      <Icon className="size-4 shrink-0" />{note}
      <div className="ml-auto flex shrink-0 gap-2">{children}</div>
    </div>
  );
}

function Submit({ node, variant = "default", children }: {
  node: UiNode; variant?: "default" | "outline"; children: React.ReactNode;
}) {
  const a = node.attributes;
  return <Button type="submit" size="sm" variant={variant} className={BTN} name={a.name} value={nodeValue(node)} disabled={a.disabled}>{children}</Button>;
}

function Trigger({ node, variant, className, children }: {
  node: UiNode; variant: "default" | "outline"; className?: string; children: React.ReactNode;
}) {
  const a = node.attributes;
  return (
    <TriggerButton trigger={a.onclickTrigger ?? ""} name={a.name} value={nodeValue(node)} disabled={a.disabled}
      variant={variant} size="sm" className={cn(BTN, className)}><Plus />{children}</TriggerButton>
  );
}

function TextField({ node, label, icon: Icon, placeholder, hint, inputMode, inputClassName, className }: {
  node: UiNode; label?: string; icon?: LucideIcon; placeholder?: string; hint?: string; inputClassName?: string; className?: string;
} & Pick<React.ComponentProps<"input">, "inputMode">) {
  const a = node.attributes;
  const id = "kratos-" + a.name;
  const props = {
    id, name: a.name, defaultValue: nodeValue(node), required: a.required, disabled: a.disabled,
    autoComplete: a.autocomplete, pattern: a.pattern, maxLength: a.maxlength, placeholder, inputMode,
    "aria-invalid": node.messages.some((m) => m.type === "error") || undefined,
    className: cn("h-9 rounded-md px-3 text-[13.5px] md:text-[13.5px]", Icon && "pl-[37px]", inputClassName),
  };
  return (
    <div className={className}>
      <Label htmlFor={id} className="mb-1.5 text-[12.5px]">{label ?? nodeLabel(node)}</Label>
      <div className="relative">
        {Icon && <Icon aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-[17px] -translate-y-1/2 text-muted-foreground" />}
        {a.type === "password" ? <PasswordInput {...props} /> : <Input {...props} type={a.type} />}
      </div>
      {hint && <p className="mt-1.5 text-[12.5px] text-muted-foreground">{hint}</p>}
      <FieldMessages messages={node.messages} />
    </div>
  );
}

function CredentialList({ nodes, icon: Icon }: { nodes: UiNode[]; icon: LucideIcon }) {
  if (!nodes.length) return null;
  return (
    <ul className="overflow-hidden rounded-lg shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_9%,transparent)]">
      {nodes.map((node) => {
        const ctx = node.meta.label?.context ?? {};
        const name = typeof ctx.display_name === "string" && ctx.display_name ? ctx.display_name : "Unnamed key";
        const added = typeof ctx.added_at === "string" ? new Date(ctx.added_at) : null;
        return (
          <li key={nodeValue(node)} className={cn(LINE, "flex items-center gap-3 py-[9px] pr-2 pl-3.5 first:border-t-0")}>
            <Icon className="size-[19px] shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <b className="block truncate text-[13.5px] font-medium">{name}</b>
              {added && !isNaN(added.getTime()) && <small className="text-xs text-muted-foreground">
                Added {added.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}
              </small>}
            </div>
            <ConfirmButton ask={`Remove “${name}”?`} className="ml-auto" name={node.attributes.name} value={nodeValue(node)}
              disabled={node.attributes.disabled} aria-label={`Remove ${name}`}>Remove</ConfirmButton>
          </li>
        );
      })}
    </ul>
  );
}

const On = () => <Badge variant="success" className="rounded-[6px] px-[7px]"><Check />On</Badge>;
const NotSetUp = () => <Badge variant="secondary" className="rounded-[6px] px-[7px] text-muted-foreground">Not set up</Badge>;

function Notice({ message }: { message: UiText }) {
  const error = message.type === "error";
  const Icon = error ? CircleAlert : message.type === "success" ? CircleCheck : Info;
  return (
    <p role={error ? "alert" : "status"} data-kratos-message={message.id}
      className={cn("flex items-center gap-2 rounded-md px-3 py-2 text-[13px] font-medium",
        error ? "bg-destructive/10 text-destructive" : message.type === "success" ? "bg-success-soft text-success" : "bg-tonal text-tonal-foreground")}>
      <Icon className="size-[17px] shrink-0" />{message.text}
    </p>
  );
}

function FieldMessages({ messages }: { messages: UiText[] }) {
  return messages.map((m) => {
    const error = m.type === "error";
    const Icon = error ? CircleAlert : m.type === "success" ? CircleCheck : Info;
    return (
      <p key={m.id + m.text} role={error ? "alert" : undefined} data-kratos-message={m.id}
        className={cn("mt-1.5 flex items-center gap-1.5 text-[12.5px]",
          error ? "text-destructive" : m.type === "success" ? "text-success" : "text-muted-foreground")}>
        <Icon className="size-[15px] shrink-0" />{m.text}
      </p>
    );
  });
}

/** Messages Kratos hangs on buttons (a failed passkey, a used code). */
function Errors({ nodes }: { nodes: (UiNode | undefined)[] }) {
  const messages = nodes.flatMap((n) => n?.messages ?? []);
  return messages.length ? <div><FieldMessages messages={messages} /></div> : null;
}

function Rest({ nodes }: { nodes: UiNode[] }) {
  return nodes.map((node, i) => <NodeField key={i} node={node} primary={false} />);
}

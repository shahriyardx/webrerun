import { Fragment } from "react";
import Link from "next/link";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { UiContainer, UiNode, UiText } from "./kratos-types";
import { OnLoadTrigger, TriggerButton } from "./trigger";

// Password-style methods come first; passkey and security keys sit under an "or" divider.
const ORDER = ["profile", "password", "code", "totp", "lookup_secret", "passkey", "webauthn"];
const ALTERNATIVE = new Set(["passkey", "webauthn"]);
// Kratos's own wording, where ours is clearer.
const LABELS: Record<number, string> = { 1070004: "Email" };

const label = (node: UiNode) => {
  const text = node.meta.label;
  if (text) return LABELS[text.id] ?? text.text;
  // The identity schema gives the email trait no title, so Kratos sends no label.
  return node.attributes.name === "traits.email" ? "Email" : "";
};
const isButton = (node: UiNode) => node.type === "input" && ["submit", "button"].includes(node.attributes.type ?? "");
const isHidden = (node: UiNode) => node.type === "input" && node.attributes.type === "hidden";
const value = (node: UiNode) => {
  const v = node.attributes.value;
  return v === undefined || v === null ? undefined : typeof v === "string" ? v : JSON.stringify(v);
};

export function Messages({ messages, className }: { messages?: UiText[]; className?: string }) {
  if (!messages?.length) return null;
  return (
    <div className={cn("grid gap-2", className)}>
      {messages.map((message) => (
        <p key={message.id + message.text} role={message.type === "error" ? "alert" : "status"} data-kratos-message={message.id}
          className={cn("rounded-xl px-3.5 py-2.5 text-sm",
            message.type === "error" ? "bg-destructive/10 text-destructive" :
              message.type === "success" ? "bg-success-soft text-success" : "bg-tonal text-tonal-foreground")}>
          {message.text}
        </p>
      ))}
    </div>
  );
}

type FieldLink = { href: string; label: string };

export { label as nodeLabel, value as nodeValue };

/** One Kratos node, drawn the way FlowForm draws it. */
export function NodeField({ node, primary, link }: { node: UiNode; primary: boolean; link?: FieldLink }) {
  const a = node.attributes;
  const text = label(node);

  if (node.type === "input") {
    if (a.type === "hidden") {
      return <>
        <input type="hidden" name={a.name} value={value(node) ?? ""} />
        {a.onloadTrigger && <OnLoadTrigger trigger={a.onloadTrigger} />}
      </>;
    }
    if (a.type === "submit" || a.type === "button") {
      const destructive = /_(unlink|remove)$/.test(a.name ?? "");
      const variant = destructive ? "destructive" : primary ? "default" : "outline";
      if (a.onclickTrigger) {
        return <TriggerButton trigger={a.onclickTrigger} name={a.name} value={value(node)} disabled={a.disabled}
          variant={variant} className="w-full">{text}</TriggerButton>;
      }
      return <Button type={a.type === "submit" ? "submit" : "button"} name={a.name} value={value(node)} disabled={a.disabled}
        variant={variant} className={destructive ? undefined : "w-full"}>{text}</Button>;
    }
    if (a.type === "checkbox") {
      return (
        <label className="flex items-center gap-2.5 text-sm">
          <input type="checkbox" name={a.name} value="true" defaultChecked={a.value === true} disabled={a.disabled}
            className="size-4 accent-primary" />
          {text}
          <Messages messages={node.messages} />
        </label>
      );
    }
    const id = "kratos-" + a.name;
    return (
      <div className="grid gap-1.5">
        {link ? (
          <div className="flex items-baseline justify-between gap-3">
            <Label htmlFor={id}>{text}</Label>
            <Link href={link.href} className="text-[12.5px] text-muted-foreground hover:text-foreground">{link.label}</Link>
          </div>
        ) : <Label htmlFor={id}>{text}</Label>}
        <Input id={id} name={a.name} type={a.type} defaultValue={value(node)} required={a.required} disabled={a.disabled}
          autoComplete={a.autocomplete} pattern={a.pattern} maxLength={a.maxlength}
          aria-invalid={node.messages.some((m) => m.type === "error") || undefined} />
        <Messages messages={node.messages} />
      </div>
    );
  }

  if (node.type === "text" && a.text) {
    const secrets = a.text.context?.secrets;
    return (
      <div className="grid gap-2">
        {text && <p className="text-sm text-muted-foreground">{text}</p>}
        {secrets?.length ?
          <ul className="grid grid-cols-2 gap-2 rounded-xl bg-surface-box p-3.5 font-mono text-sm">
            {secrets.map((secret) => <li key={secret.text}>{secret.text}</li>)}
          </ul> :
          <code className="rounded-xl bg-surface-box px-3.5 py-2.5 font-mono text-sm break-all select-all">{a.text.text}</code>}
      </div>
    );
  }

  if (node.type === "img" && a.src) {
    return (
      <figure className="grid justify-items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- Kratos sends the QR code as a data URI */}
        <img src={a.src} width={a.width} height={a.height} alt={text || "QR code"}
          className="rounded-xl bg-white p-2 shadow-(--hairline)" />
        {text && <figcaption className="text-center text-xs text-muted-foreground">{text}</figcaption>}
      </figure>
    );
  }

  if (node.type === "a" && a.href) {
    return <a href={a.href} className="text-sm font-medium text-primary hover:underline">{a.title?.text ?? text}</a>;
  }

  return null;
}

/** Kratos's webauthn.js, which the passkey and security key buttons call. */
export function FlowScripts({ nodes, nonce }: { nodes: UiNode[]; nonce?: string }) {
  const scripts = new Map(nodes.filter((n) => n.type === "script" && n.attributes.src).map((n) => [n.attributes.src!, n]));
  return [...scripts.values()].map(({ attributes: a }) => (
    <script key={a.src} id={a.id} src={a.src} async nonce={nonce} integrity={a.integrity}
      crossOrigin={a.crossorigin === "use-credentials" ? "use-credentials" : "anonymous"}
      referrerPolicy={a.referrerpolicy as React.HTMLAttributeReferrerPolicy | undefined} />
  ));
}

/**
 * Draws a Kratos ui container as one form. `groups` limits it to some methods (the
 * settings page draws one form per method); "default" nodes such as the CSRF token
 * always come along.
 */
export function FlowForm({ ui, groups, showMessages = true, divider = true, links }: {
  ui: UiContainer;
  groups?: string[];
  showMessages?: boolean;
  /** Draw "or" between password and passkey sign-in. */
  divider?: boolean;
  /** A small link beside a field's label, keyed by field name, such as "Forgot?" next to password. */
  links?: Record<string, FieldLink>;
}) {
  const nodes = ui.nodes.filter((n) => n.type !== "script" && (n.group === "default" || !groups || groups.includes(n.group)));
  const rank = (group: string) => (ORDER.indexOf(group) + 1 || ORDER.length + 1);
  const sections = [...new Set(nodes.map((n) => n.group).filter((g) => g !== "default"))].sort((x, y) => rank(x) - rank(y));
  const main = sections.filter((g) => !ALTERNATIVE.has(g));
  const alternatives = sections.filter((g) => ALTERNATIVE.has(g));
  const shared = nodes.filter((n) => n.group === "default");
  // One blue button per form: the first method submit of the main methods.
  const primaryNode = main.flatMap((g) => nodes.filter((n) => n.group === g))
    .find((n) => n.attributes.type === "submit" && n.attributes.name === "method");

  const section = (group: string) => {
    const own = nodes.filter((n) => n.group === group);
    const fields = own.filter((n) => !isButton(n));
    const buttons = own.filter(isButton);
    return (
      <div key={group} className="grid gap-3.5" data-group={group}>
        {fields.map((node, i) => <NodeField key={i} node={node} primary={false} link={links?.[node.attributes.name ?? ""]} />)}
        {buttons.length > 0 && <div className="grid gap-2.5">
          {buttons.map((node, i) => <NodeField key={i} node={node} primary={node === primaryNode} />)}
        </div>}
      </div>
    );
  };

  return (
    <form action={ui.action} method={ui.method} className="grid gap-4">
      {showMessages && <Messages messages={ui.messages} />}
      {shared.filter(isHidden).map((node, i) => <NodeField key={"h" + i} node={node} primary={false} />)}
      {shared.filter((n) => !isHidden(n)).map((node, i) => <NodeField key={"s" + i} node={node} primary={false} link={links?.[node.attributes.name ?? ""]} />)}
      {main.map(section)}
      {alternatives.map((group, i) => (
        <Fragment key={group}>
          {divider && (main.length > 0 || i > 0) && (
            <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden>
              <span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" />
            </div>
          )}
          {section(group)}
        </Fragment>
      ))}
    </form>
  );
}

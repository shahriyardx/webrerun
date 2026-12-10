import { getSettingsFlow, type OryPageParams } from "@ory/nextjs/app";
import { Fingerprint, KeyRound, Mail, ShieldCheck, Smartphone } from "lucide-react";

import { FlowForm, FlowScripts, Messages } from "@/components/auth/flow-form";
import type { UiContainer } from "@/components/auth/kratos-types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { IconTile, type TileTone } from "@/components/ui/icon-tile";
import { oryConfig, scriptNonce, withFlow } from "@/lib/auth";

const SECTIONS: { group: string; title: string; description: string; icon: typeof Mail; tone: TileTone }[] = [
  { group: "profile", title: "Email", description: "The address you sign in with.", icon: Mail, tone: "primary" },
  { group: "password", title: "Password", description: "Use a long password you do not use anywhere else.", icon: KeyRound, tone: "violet" },
  { group: "totp", title: "Authenticator app", description: "Ask for a code from your phone after the password.", icon: Smartphone, tone: "teal" },
  { group: "passkey", title: "Passkeys", description: "Sign in with your fingerprint, face, or device PIN.", icon: Fingerprint, tone: "emerald" },
  { group: "webauthn", title: "Security keys", description: "Use a hardware key as a second step.", icon: ShieldCheck, tone: "amber" },
  { group: "lookup_secret", title: "Backup codes", description: "One-time codes for when you lose your phone.", icon: ShieldCheck, tone: "sky" },
];

export default async function AccountPage({ searchParams }: OryPageParams) {
  const flow = await getSettingsFlow(oryConfig(), await withFlow(searchParams));
  if (!flow) return null;
  const ui = flow.ui as UiContainer;
  const groups = new Set(ui.nodes.map((node) => node.group));

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-5">
      <header className="page-heading">
        <h1>Account</h1>
        <p>Your sign-in email, password, and second steps.</p>
      </header>
      <FlowScripts nodes={ui.nodes} nonce={await scriptNonce()} />
      <Messages messages={ui.messages} />
      {SECTIONS.filter(({ group }) => groups.has(group)).map(({ group, title, description, icon: Icon, tone }) => (
        <Card key={group} id={group}>
          <CardHeader className="flex items-center gap-3">
            <IconTile tone={tone}><Icon /></IconTile>
            <div className="grid gap-0.5">
              <CardTitle className="text-base"><h2>{title}</h2></CardTitle>
              <CardDescription>{description}</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="[&_button]:w-auto [&_button]:justify-self-start">
            <FlowForm ui={ui} groups={[group]} showMessages={false} />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

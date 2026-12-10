import { getLoginFlow, type OryPageParams } from "@ory/nextjs/app";
import { redirect } from "next/navigation";

import { AuthCard } from "@/components/auth/auth-card";
import { FlowForm, FlowScripts } from "@/components/auth/flow-form";
import type { UiContainer } from "@/components/auth/kratos-types";
import { api } from "@/lib/api";
import { oryConfig, scriptNonce, withFlow } from "@/lib/auth";

export default async function LoginPage({ searchParams }: OryPageParams) {
  const params = await withFlow(searchParams);
  if (!params.flow) {
    const { needed } = await api<{ needed: boolean }>("/api/setup");
    if (needed) redirect("/setup");
  }
  const flow = await getLoginFlow(oryConfig(), params);
  if (!flow) return null;
  const ui = flow.ui as UiContainer;
  const secondFactor = flow.requested_aal === "aal2";
  const nonce = await scriptNonce();
  const form = <>
    <FlowScripts nodes={ui.nodes} nonce={nonce} />
    <FlowForm ui={ui} divider={false} links={{ password: { href: "/recovery", label: "Forgot?" } }} />
  </>;

  if (secondFactor) {
    return (
      <AuthCard title="Two-step check" description="Confirm it is you with your authenticator app or passkey."
        note={<a href="/logout">Use another account</a>}>{form}</AuthCard>
    );
  }
  if (flow.refresh) {
    return <AuthCard title="Confirm it is you" description="Sign in again to continue.">{form}</AuthCard>;
  }
  return <AuthCard note="Need an account? Ask your admin.">{form}</AuthCard>;
}

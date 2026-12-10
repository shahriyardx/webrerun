import Link from "next/link";
import { getRecoveryFlow, type OryPageParams } from "@ory/nextjs/app";

import { AuthCard } from "@/components/auth/auth-card";
import { FlowForm } from "@/components/auth/flow-form";
import type { UiContainer } from "@/components/auth/kratos-types";
import { oryConfig, withFlow } from "@/lib/auth";

export default async function RecoveryPage({ searchParams }: OryPageParams) {
  const flow = await getRecoveryFlow(oryConfig(), await withFlow(searchParams));
  if (!flow) return null;
  const sent = flow.state === "sent_email";
  return (
    <AuthCard title="Recover your account"
      description={sent ? "Enter the code from the email we sent you." : "Enter your email. We will send you a code to sign in."}
      note={<Link href="/login">Back to sign in</Link>}>
      <FlowForm ui={flow.ui as UiContainer} />
    </AuthCard>
  );
}

import Link from "next/link";
import { getVerificationFlow, type OryPageParams } from "@ory/nextjs/app";

import { AuthCard } from "@/components/auth/auth-card";
import { FlowForm } from "@/components/auth/flow-form";
import type { UiContainer } from "@/components/auth/kratos-types";
import { oryConfig, withFlow } from "@/lib/auth";

export default async function VerificationPage({ searchParams }: OryPageParams) {
  const flow = await getVerificationFlow(oryConfig(), await withFlow(searchParams));
  if (!flow) return null;
  return (
    <AuthCard title="Verify your email"
      description={flow.state === "passed_challenge" ? "Your email is verified." : "Enter the code from the email we sent you."}
      note={<Link href="/login">Back to sign in</Link>}>
      <FlowForm ui={flow.ui as UiContainer} />
    </AuthCard>
  );
}

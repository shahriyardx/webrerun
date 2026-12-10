import { getSettingsFlow, type OryPageParams } from "@ory/nextjs/app";

import { FlowScripts } from "@/components/auth/flow-form";
import type { UiContainer } from "@/components/auth/kratos-types";
import { oryConfig, scriptNonce, withFlow } from "@/lib/auth";
import { AccountSettings } from "./account";

export default async function AccountPage({ searchParams }: OryPageParams) {
  const flow = await getSettingsFlow(oryConfig(), await withFlow(searchParams));
  if (!flow) return null;
  const ui = flow.ui as UiContainer;
  return (
    <>
      <FlowScripts nodes={ui.nodes} nonce={await scriptNonce()} />
      <AccountSettings ui={ui} />
    </>
  );
}

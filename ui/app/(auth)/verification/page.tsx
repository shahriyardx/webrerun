import { getVerificationFlow, type OryPageParams } from "@ory/nextjs/app";
import { Verification } from "@ory/elements-react/theme";
import { browserFlow, oryConfig } from "@/lib/auth";

export default async function VerificationPage({ searchParams }: OryPageParams) {
  const config = oryConfig();
  const flow = await getVerificationFlow(config, searchParams);
  return flow ? <Verification flow={browserFlow(flow)} config={config} /> : null;
}

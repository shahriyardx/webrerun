import { getRecoveryFlow, type OryPageParams } from "@ory/nextjs/app";
import { Recovery } from "@ory/elements-react/theme";
import { browserFlow, oryConfig } from "@/lib/auth";

export default async function RecoveryPage({ searchParams }: OryPageParams) {
  const config = oryConfig();
  const flow = await getRecoveryFlow(config, searchParams);
  return flow ? <Recovery flow={browserFlow(flow)} config={config} /> : null;
}

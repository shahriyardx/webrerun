import { Settings } from "@ory/elements-react/theme";
import { getSettingsFlow, type OryPageParams } from "@ory/nextjs/app";
import "@ory/elements-react/theme/styles.css";
import { browserFlow, oryConfig } from "@/lib/auth";

export default async function AccountPage({ searchParams }: OryPageParams) {
  const config = oryConfig();
  const flow = await getSettingsFlow(config, searchParams);
  return flow ? <div className="mx-auto max-w-2xl"><Settings flow={browserFlow(flow)} config={config} /></div> : null;
}

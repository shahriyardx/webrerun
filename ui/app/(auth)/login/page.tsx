import { getLoginFlow, type OryPageParams } from "@ory/nextjs/app";
import { Login } from "@ory/elements-react/theme";
import { redirect } from "next/navigation";

import { api } from "@/lib/api";
import { browserFlow, oryConfig } from "@/lib/auth";

export default async function LoginPage({ searchParams }: OryPageParams) {
  const params = await searchParams;
  if (!params.flow) {
    const { needed } = await api<{ needed: boolean }>("/api/setup");
    if (needed) redirect("/setup");
  }
  const config = oryConfig();
  const flow = await getLoginFlow(config, params);
  return flow ? <Login flow={browserFlow(flow)} config={config} /> : null;
}

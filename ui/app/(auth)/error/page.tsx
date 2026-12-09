import { getError, type OryPageParams } from "@ory/nextjs/app";
import { Error as FlowError } from "@ory/elements-react/theme";
import { browserFlow, oryConfig } from "@/lib/auth";

export default async function AuthErrorPage({ searchParams }: OryPageParams) {
  const error = await getError(searchParams);
  return <FlowError error={browserFlow(error)} config={oryConfig()} />;
}

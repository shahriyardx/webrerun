import Link from "next/link";
import { getError, type OryPageParams } from "@ory/nextjs/app";

import { AuthCard } from "@/components/auth/auth-card";

export default async function AuthErrorPage({ searchParams }: OryPageParams) {
  const result = await getError(searchParams);
  const detail = "error" in result && typeof result.error === "object" && result.error ? result.error as { message?: string; reason?: string } : undefined;
  const message = detail ? detail.reason || detail.message : "error_description" in result ? result.error_description : undefined;
  return (
    <AuthCard title="Something went wrong" description={message || "The sign-in service could not finish this request."}
      note={<Link href="/login">Back to sign in</Link>}>
      <p className="text-sm text-muted-foreground">Try again. If it keeps happening, ask your workspace owner to check the server logs.</p>
    </AuthCard>
  );
}

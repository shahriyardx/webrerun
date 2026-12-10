import Link from "next/link";

import { AuthCard } from "@/components/auth/auth-card";

export default function ServiceUnavailable() {
  return (
    <main className="grid min-h-dvh place-items-center bg-background px-5 py-12">
      <AuthCard title="Sign-in is unavailable" description="WebRerun could not reach the identity service."
        note={<Link href="/login">Try again</Link>}>
        <p className="text-[13px] text-muted-foreground">If this keeps happening, ask your admin to check the identity service.</p>
      </AuthCard>
    </main>
  );
}

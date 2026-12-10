import { redirect } from "next/navigation";

import { AuthCard } from "@/components/auth/auth-card";
import { api } from "@/lib/api";
import { SetupForm } from "./form";

export default async function SetupPage() {
  const { needed } = await api<{ needed: boolean }>("/api/setup");
  if (!needed) redirect("/login");
  return (
    <AuthCard title="Set up WebRerun" description="Create the owner account for this installation."
      note="This page works only once. After this, only people you add can sign in.">
      <SetupForm />
    </AuthCard>
  );
}

import { Navigate } from "react-router";

import { AuthCard } from "@/components/auth/auth-card";
import { Loading, PageError } from "@/components/page-state";
import { useApi } from "@/lib/use-api";
import { SetupForm } from "./form";

export default function SetupPage() {
  const { data, error } = useApi<{ needed: boolean }>("/auth/setup");
  if (error) return <AuthCard><PageError message={error.message} /></AuthCard>;
  if (!data) return <Loading shape="auth" />;
  if (!data.needed) return <Navigate to="/login" replace />;
  return (
    <AuthCard title="Set up WebRerun" description="Create the owner account for this installation."
      note="This page works only once. After this, only people you add can sign in.">
      <SetupForm />
    </AuthCard>
  );
}

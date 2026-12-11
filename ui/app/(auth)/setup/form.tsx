import { useActionState } from "react";
import { useNavigate } from "react-router";

import { authButton, authField } from "@/components/auth/auth-card";
import { PasswordInput } from "@/components/password-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, apiMessage } from "@/lib/http";

export function SetupForm() {
  const navigate = useNavigate();
  const [error, action, pending] = useActionState(async (_previous: string, data: FormData) => {
    try {
      await api("/auth/setup", { method: "POST", body: JSON.stringify({ email: data.get("email"), password: data.get("password") }) });
    } catch (cause) {
      return apiMessage(cause);
    }
    navigate("/sessions", { replace: true });
    return "";
  }, "");
  return (
    <form action={action} className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="setup-email">Email address</Label>
        <Input id="setup-email" name="email" type="email" autoComplete="email" required className={authField} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="setup-password">Password</Label>
        <PasswordInput id="setup-password" name="password" autoComplete="new-password" minLength={8} maxLength={72} required className={authField} />
        <p className="text-xs text-muted-foreground">Use 8 to 72 characters.</p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2.5 text-[13px] text-destructive">{error}</p>}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending} className={authButton}>
          {pending ? "Creating owner account…" : "Create owner account"}
        </Button>
      </div>
    </form>
  );
}

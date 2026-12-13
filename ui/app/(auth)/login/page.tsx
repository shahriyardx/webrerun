import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { CircleAlert, Fingerprint } from "lucide-react";
import { z } from "zod";

import { AuthCard, authButton, authField } from "@/components/auth/auth-card";
import { PasswordInput } from "@/components/password-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { email, FieldMessage, invalid, useZodForm } from "@/lib/form";
import { api, ApiError, nextPath } from "@/lib/http";
import { canSignInWithPasskey, passkeyError, signInWithPasskey } from "@/lib/passkey";

const schema = z.object({
  email,
  password: z.string().min(1, "Enter your password."),
});

/** Mockup 18, frames A and A2. */
export default function LoginPage() {
  const navigate = useNavigate();
  const next = nextPath(useSearchParams()[0].get("next"));
  const [error, setError] = useState("");
  const [passkeyPending, setPasskeyPending] = useState(false);
  const [passkeys] = useState(canSignInWithPasskey);
  const form = useZodForm(schema, { email: "", password: "" });
  const { errors, isSubmitting } = form.formState;
  const pending = isSubmitting || passkeyPending;

  useEffect(() => {
    api<{ needed: boolean }>("/auth/setup").then(({ needed }) => { if (needed) navigate("/setup", { replace: true }); }, () => undefined);
  }, [navigate]);

  const submit = form.handleSubmit(async (values) => {
    setError("");
    try {
      await api("/auth/login", { method: "POST", body: JSON.stringify(values) });
    } catch (cause) {
      // A wrong email or password belongs under the password; anything else (rate limit, outage) goes on top.
      if (cause instanceof ApiError && cause.status === 401) form.setError("password", { message: cause.message }, { shouldFocus: true });
      else setError(passkeyError(cause));
      return;
    }
    navigate(next, { replace: true });
  });

  async function passkey() {
    setPasskeyPending(true);
    setError("");
    try {
      await signInWithPasskey();
      navigate(next, { replace: true });
    } catch (cause) {
      setError(passkeyError(cause));
      setPasskeyPending(false);
    }
  }

  return (
    <AuthCard note="Need an account? Ask your admin.">
      <form onSubmit={submit} noValidate className="grid gap-4">
        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-control bg-destructive/10 px-3 py-2.5 text-[13px] text-destructive">
            <CircleAlert className="size-4 shrink-0" aria-hidden />{error}
          </p>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor="login-email">Email</Label>
          <Input id="login-email" type="email" autoComplete="username webauthn" autoFocus className={authField}
            {...invalid("login-email", errors.email)} {...form.register("email")} />
          <FieldMessage id="login-email" error={errors.email} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="login-password">Password</Label>
          <PasswordInput id="login-password" autoComplete="current-password" className={authField}
            {...invalid("login-password", errors.password)} {...form.register("password")} />
          <FieldMessage id="login-password" error={errors.password} />
        </div>
        <div className="flex justify-end">
          <Button type="submit" disabled={pending} className={authButton}>Sign in</Button>
        </div>
        {passkeys && <>
          <div className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">or</div>
          <Button type="button" variant="outline" disabled={pending} className={authButton} onClick={() => void passkey()}>
            <Fingerprint data-icon="inline-start" />Sign in with passkey
          </Button>
        </>}
      </form>
    </AuthCard>
  );
}

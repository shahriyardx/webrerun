import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { CircleAlert, Fingerprint } from "lucide-react";

import { AuthCard, authButton, authField } from "@/components/auth/auth-card";
import { PasswordInput } from "@/components/password-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/http";
import { canSignInWithPasskey, passkeyError, signInWithPasskey } from "@/lib/passkey";

/** Mockup 18, frames A and A2. */
export default function LoginPage() {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [passkeys] = useState(canSignInWithPasskey);

  useEffect(() => {
    api<{ needed: boolean }>("/auth/setup").then(({ needed }) => { if (needed) navigate("/setup", { replace: true }); }, () => undefined);
  }, [navigate]);

  async function run(signIn: () => Promise<unknown>) {
    setPending(true);
    setError("");
    try {
      await signIn();
      navigate("/sessions", { replace: true });
    } catch (cause) {
      setError(passkeyError(cause));
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(() => api("/auth/login", {
      method: "POST", body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
    }));
  }

  return (
    <AuthCard note="Need an account? Ask your admin.">
      <form onSubmit={submit} className="grid gap-4">
        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2.5 text-[13px] text-destructive">
            <CircleAlert className="size-4 shrink-0" aria-hidden />{error}
          </p>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor="login-email">Email</Label>
          <Input id="login-email" name="email" type="email" autoComplete="username webauthn" required autoFocus className={authField} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="login-password">Password</Label>
          <PasswordInput id="login-password" name="password" autoComplete="current-password" required className={authField} />
        </div>
        <div className="flex justify-end">
          <Button type="submit" disabled={pending} className={authButton}>Sign in</Button>
        </div>
        {passkeys && <>
          <div className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">or</div>
          <Button type="button" variant="outline" disabled={pending} className={authButton} onClick={() => void run(signInWithPasskey)}>
            <Fingerprint data-icon="inline-start" />Sign in with passkey
          </Button>
        </>}
      </form>
    </AuthCard>
  );
}

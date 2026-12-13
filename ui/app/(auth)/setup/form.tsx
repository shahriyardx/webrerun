import { useState } from "react";
import { useNavigate } from "react-router";
import { z } from "zod";

import { authButton, authField } from "@/components/auth/auth-card";
import { PasswordInput } from "@/components/password-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { email, FieldMessage, invalid, password, useZodForm } from "@/lib/form";
import { api, apiMessage } from "@/lib/http";

const schema = z.object({ email, password });

export function SetupForm() {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const form = useZodForm(schema, { email: "", password: "" });
  const { errors, isSubmitting: pending } = form.formState;
  const submit = form.handleSubmit(async (values) => {
    setError("");
    try {
      await api("/auth/setup", { method: "POST", body: JSON.stringify(values) });
    } catch (cause) {
      setError(apiMessage(cause));
      return;
    }
    navigate("/sessions", { replace: true });
  });
  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="setup-email">Email address</Label>
        <Input id="setup-email" type="email" autoComplete="email" className={authField} {...invalid("setup-email", errors.email)} {...form.register("email")} />
        <FieldMessage id="setup-email" error={errors.email} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="setup-password">Password</Label>
        <PasswordInput id="setup-password" autoComplete="new-password" className={authField} {...invalid("setup-password", errors.password)} {...form.register("password")} />
        <FieldMessage id="setup-password" error={errors.password} />
        <p className="text-xs text-muted-foreground">Use 8 to 72 characters.</p>
      </div>
      {error && <p role="alert" className="rounded-control bg-destructive/10 px-3 py-2.5 text-[13px] text-destructive">{error}</p>}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending} className={authButton}>
          {pending ? "Creating owner account…" : "Create owner account"}
        </Button>
      </div>
    </form>
  );
}

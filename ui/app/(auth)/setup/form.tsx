"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { setup } from "./actions";

export function SetupForm() {
  const [error, action, pending] = useActionState(setup, "");
  return (
    <form action={action} className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="setup-email">Email address</Label>
        <Input id="setup-email" name="email" type="email" autoComplete="email" required />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="setup-password">Password</Label>
        <Input id="setup-password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        <p className="text-xs text-muted-foreground">Use at least 8 characters.</p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2.5 text-[13px] text-destructive">{error}</p>}
      <Button type="submit" disabled={pending}>
        {pending ? "Creating owner account…" : "Create owner account"}
      </Button>
    </form>
  );
}

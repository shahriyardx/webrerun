"use client";

import { useActionState } from "react";
import { ArrowRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { setup } from "./actions";

export function SetupForm() {
  const [error, action, pending] = useActionState(setup, "");
  return (
    <form action={action} className="grid gap-5">
      <div className="grid gap-2">
        <Label htmlFor="setup-email">Email address</Label>
        <Input className="h-10" id="setup-email" name="email" type="email" autoComplete="email" required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="setup-password">Password</Label>
        <Input className="h-10" id="setup-password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        <p className="text-xs text-muted-foreground">Use at least 8 characters.</p>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" size="lg" disabled={pending} className="justify-between">
        {pending ? "Creating administrator…" : "Create administrator"} <ArrowRight data-icon="inline-end" />
      </Button>
    </form>
  );
}

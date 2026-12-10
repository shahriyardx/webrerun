"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

// Kratos's webauthn.js defines these on window (oryPasskeyLogin, oryPasskeyRegistration, ...).
function call(name: string) {
  const fn = (window as unknown as Record<string, (() => void) | undefined>)[name];
  if (typeof fn !== "function") return false;
  fn();
  return true;
}

export function TriggerButton({ trigger, children, variant = "outline", ...props }:
  React.ComponentProps<typeof Button> & { trigger: string }) {
  return <Button type="button" variant={variant} onClick={() => call(trigger)} {...props}>{children}</Button>;
}

// The script loads async, so wait for it before running an onload trigger such as passkey autofill.
export function OnLoadTrigger({ trigger }: { trigger: string }) {
  useEffect(() => {
    let tries = 0;
    const timer = setInterval(() => {
      if (call(trigger) || ++tries > 50) clearInterval(timer);
    }, 100);
    return () => clearInterval(timer);
  }, [trigger]);
  return null;
}

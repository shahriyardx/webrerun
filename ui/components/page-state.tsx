import { Link } from "react-router";
import { ArrowRight, SearchX } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export function Loading() {
  return <p role="status" className="py-16 text-center text-sm text-muted-foreground">Loading…</p>;
}

export function PageError({ message }: { message: string }) {
  return <Alert variant="destructive"><AlertDescription>{message}</AlertDescription></Alert>;
}

export function NotFound() {
  return (
    <section className="empty-state">
      <SearchX className="mb-2 size-8 text-primary" aria-hidden />
      <h2>Page not found</h2>
      <p>This page does not exist, or the link is no longer valid.</p>
      <Button asChild className="mt-2"><Link to="/sessions">Go to Sessions <ArrowRight data-icon="inline-end" /></Link></Button>
    </section>
  );
}

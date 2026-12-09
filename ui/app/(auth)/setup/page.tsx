import { redirect } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import { api } from "@/lib/api";
import { SetupForm } from "./form";

export default async function SetupPage() {
  const { needed } = await api<{ needed: boolean }>("/api/setup");
  if (!needed) redirect("/login");
  return (
    <Card className="shadow-sm">
      <CardHeader className="gap-2">
        <CardTitle><h1 className="text-2xl tracking-tight">Set up WebRerun</h1></CardTitle>
        <CardDescription>Create the first administrator for this installation.</CardDescription>
      </CardHeader>
      <CardContent><SetupForm /></CardContent>
    </Card>
  );
}

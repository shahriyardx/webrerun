import { Brand } from "@/components/brand";
import "@ory/elements-react/theme/styles.css";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth-surface min-h-dvh px-5 py-8">
      <div className="mx-auto flex w-full max-w-md flex-col gap-8">
        <Brand />
        {children}
      </div>
    </main>
  );
}

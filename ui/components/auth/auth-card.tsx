import { Link } from "react-router";

/** Option B from docs/mockups/6-login-options.html: one quiet card, one line under it (mockup 18, frames A and B). */
export const authField = "h-9 rounded-control";
export const authButton = "h-9 rounded-control";

export function AuthCard({ title, description, children, note }: {
  title?: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  note?: React.ReactNode;
}) {
  return (
    <main className="grid min-h-dvh place-items-center bg-background px-5 py-12">
    <div className="grid w-full max-w-[360px] gap-3.5">
      <section className="auth-card grid gap-4 rounded-card bg-surface p-7 shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent),0_1px_2px_rgb(0_0_0/0.04)]">
        <Link to="/login" className="mb-1.5 flex w-fit items-center gap-2.5 rounded-item text-[15px] font-semibold focus-visible:outline-2">
          <span className="grid size-7 place-items-center rounded-control bg-primary bg-linear-to-b from-white/20 to-black/5 shadow-[inset_0_1px_0_rgb(255_255_255/0.25)]" aria-hidden>
            <svg viewBox="0 0 10 12" className="ml-0.5 size-3 fill-white"><path d="M0 0l10 6-10 6z" /></svg>
          </span>
          WebRerun
        </Link>
        {title && (
          <header className="grid gap-1">
            <h1 className="text-lg font-semibold tracking-[-0.02em]">{title}</h1>
            {description && <p className="text-[13px] text-muted-foreground">{description}</p>}
          </header>
        )}
        {children}
      </section>
      {note && <p className="text-center text-[12.5px] text-muted-foreground [&_a]:font-medium [&_a]:text-foreground [&_a:hover]:text-primary">{note}</p>}
    </div>
    </main>
  );
}

import type { ReactNode } from "react";
import { FormAlert } from "./form-alert";

interface AuthCardProps {
  title: string;
  description: string;
  supabaseConfigured: boolean;
  children: ReactNode;
  footer?: ReactNode;
}

export function AuthCard({
  title,
  description,
  supabaseConfigured,
  children,
  footer,
}: AuthCardProps) {
  return (
    <div className="mx-auto w-full max-w-md py-6">
      <section className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 shadow-sm">
        <header className="space-y-1.5 border-b border-[var(--border)] pb-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
            Authentication
          </p>
          <h1 className="text-xl font-bold tracking-tight">{title}</h1>
          <p className="text-sm text-[var(--muted-foreground)]">{description}</p>
        </header>

        <div className="mt-5 space-y-4">
          {!supabaseConfigured && (
            <FormAlert
              variant="info"
              message="Supabase Auth is not configured in this environment. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to enable authentication."
            />
          )}
          {children}
        </div>

        {footer && (
          <footer className="mt-6 border-t border-[var(--border)] pt-4 text-sm text-[var(--muted-foreground)]">
            {footer}
          </footer>
        )}
      </section>
    </div>
  );
}

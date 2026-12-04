import Link from "next/link";
import { ArrowLeft, ShieldOff } from "lucide-react";

interface AdminAccessDeniedProps {
  title?: string;
  message?: string;
}

export function AdminAccessDenied({
  title = "Platform admin access unavailable",
  message = "This internal operations area requires an active database-backed platform administrator role. Customer organization roles do not grant platform administration privileges.",
}: AdminAccessDeniedProps) {
  return (
    <div
      data-testid="platform-admin-denied"
      className="mx-auto max-w-lg space-y-4 rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-center"
    >
      <ShieldOff className="mx-auto h-8 w-8 text-[var(--muted-foreground)]" aria-hidden="true" />
      <h1 className="text-xl font-bold tracking-tight">{title}</h1>
      <p className="text-sm leading-relaxed text-[var(--muted-foreground)]">{message}</p>
      <div>
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1.5 rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Dashboard</span>
        </Link>
      </div>
    </div>
  );
}

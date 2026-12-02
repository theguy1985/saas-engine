import Link from "next/link";
import { AuthCard } from "@/components/auth/auth-card";
import { FormAlert } from "@/components/auth/form-alert";
import { getAuthConfigurationState } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

interface AuthErrorPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getReasonMessage(reason: string | undefined): string {
  switch (reason) {
    case "unconfigured":
      return "Authentication callback could not complete because Supabase is not configured.";
    case "missing_parameters":
      return "The verification link is incomplete or missing required parameters.";
    case "expired_or_invalid":
    default:
      return "This confirmation or recovery link is invalid or has expired. Please request a new link or sign in.";
  }
}

export default async function AuthErrorPage({ searchParams }: AuthErrorPageProps) {
  const params = await searchParams;
  const reason = typeof params.reason === "string" ? params.reason : undefined;
  const { configured } = getAuthConfigurationState();

  return (
    <AuthCard
      title="Verification failed"
      description="We could not verify your authentication link."
      supabaseConfigured={configured}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/auth/sign-in"
            className="font-medium text-[var(--foreground)] underline underline-offset-4"
          >
            Back to sign in
          </Link>
          <Link
            href="/auth/forgot-password"
            className="font-medium text-[var(--foreground)] underline underline-offset-4"
          >
            Reset password
          </Link>
        </div>
      }
    >
      <FormAlert variant="error" message={getReasonMessage(reason)} />
      <div className="flex flex-wrap gap-2">
        <Link
          href="/auth/sign-in"
          className="inline-flex flex-1 items-center justify-center rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
        >
          Go to sign in
        </Link>
        <Link
          href="/auth/sign-up"
          className="inline-flex flex-1 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] px-4 py-2 text-sm font-medium hover:bg-[var(--muted)]"
        >
          Create account
        </Link>
      </div>
    </AuthCard>
  );
}

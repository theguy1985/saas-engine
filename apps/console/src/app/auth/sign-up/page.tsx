import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { SignUpForm } from "@/components/auth/sign-up-form";
import { DEFAULT_AUTHENTICATED_REDIRECT, sanitizeRedirectPath } from "@/lib/auth/redirects";
import { getAuthConfigurationState, getCurrentUser } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

interface SignUpPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function SignUpPage({ searchParams }: SignUpPageProps) {
  const params = await searchParams;
  const rawNext = typeof params.next === "string" ? params.next : undefined;
  const safeNext = sanitizeRedirectPath(rawNext, DEFAULT_AUTHENTICATED_REDIRECT);
  const { configured } = getAuthConfigurationState();

  if (configured) {
    const user = await getCurrentUser();
    if (user) {
      redirect(safeNext);
    }
  }

  const signInHref =
    rawNext && safeNext !== DEFAULT_AUTHENTICATED_REDIRECT
      ? `/auth/sign-in?next=${encodeURIComponent(safeNext)}`
      : "/auth/sign-in";

  return (
    <AuthCard
      title="Create account"
      description="Register with your email and password. Your profile is provisioned automatically."
      supabaseConfigured={configured}
      footer={
        <p>
          Already have an account?{" "}
          <Link
            href={signInHref}
            className="font-medium text-[var(--foreground)] underline underline-offset-4"
          >
            Sign in
          </Link>
        </p>
      }
    >
      <SignUpForm disabled={!configured} nextPath={safeNext} />
    </AuthCard>
  );
}

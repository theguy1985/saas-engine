import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { SignInForm } from "@/components/auth/sign-in-form";
import { DEFAULT_AUTHENTICATED_REDIRECT, sanitizeRedirectPath } from "@/lib/auth/redirects";
import { getAuthConfigurationState, getCurrentUser } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

interface SignInPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function readSingleParam(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const params = await searchParams;
  const safeNext = sanitizeRedirectPath(
    readSingleParam(params.next),
    DEFAULT_AUTHENTICATED_REDIRECT,
  );
  const { configured } = getAuthConfigurationState();

  if (configured) {
    const user = await getCurrentUser();
    if (user) {
      redirect(safeNext);
    }
  }

  const status = readSingleParam(params.status);
  const statusBanner = status === "signed_out" ? "You have been signed out securely." : null;
  const rawNext = readSingleParam(params.next);
  const signUpHref =
    rawNext && safeNext !== DEFAULT_AUTHENTICATED_REDIRECT
      ? `/auth/sign-up?next=${encodeURIComponent(safeNext)}`
      : "/auth/sign-up";

  return (
    <AuthCard
      title="Sign in"
      description="Access your account and profile using your email and password."
      supabaseConfigured={configured}
      footer={
        <p>
          Need an account?{" "}
          <Link
            href={signUpHref}
            className="font-medium text-[var(--foreground)] underline underline-offset-4"
          >
            Create an account
          </Link>
        </p>
      }
    >
      <SignInForm nextPath={safeNext} disabled={!configured} statusBanner={statusBanner} />
    </AuthCard>
  );
}

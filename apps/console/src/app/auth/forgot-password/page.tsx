import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { DEFAULT_AUTHENTICATED_REDIRECT } from "@/lib/auth/redirects";
import { getAuthConfigurationState, getCurrentUser } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage() {
  const { configured } = getAuthConfigurationState();

  if (configured) {
    const user = await getCurrentUser();
    if (user) {
      redirect(DEFAULT_AUTHENTICATED_REDIRECT);
    }
  }

  return (
    <AuthCard
      title="Forgot password"
      description="Enter your email address to receive a password recovery link."
      supabaseConfigured={configured}
      footer={
        <p>
          Remembered your password?{" "}
          <Link
            href="/auth/sign-in"
            className="font-medium text-[var(--foreground)] underline underline-offset-4"
          >
            Back to sign in
          </Link>
        </p>
      }
    >
      <ForgotPasswordForm disabled={!configured} />
    </AuthCard>
  );
}

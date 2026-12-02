import Link from "next/link";
import { AuthCard } from "@/components/auth/auth-card";
import { FormAlert } from "@/components/auth/form-alert";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { getAuthConfigurationState, getCurrentUser } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

export default async function ResetPasswordPage() {
  const { configured } = getAuthConfigurationState();
  const user = configured ? await getCurrentUser() : null;

  return (
    <AuthCard
      title="Reset password"
      description="Choose a new password for your account."
      supabaseConfigured={configured}
      footer={
        <p>
          Need a fresh link?{" "}
          <Link
            href="/auth/forgot-password"
            className="font-medium text-[var(--foreground)] underline underline-offset-4"
          >
            Request password recovery
          </Link>
        </p>
      }
    >
      {configured && !user ? (
        <div className="space-y-4">
          <FormAlert
            variant="error"
            message="Your password recovery link is missing, invalid, or has expired. Request a new recovery link to continue."
          />
          <Link
            href="/auth/forgot-password"
            className="inline-flex w-full items-center justify-center rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
          >
            Request new recovery link
          </Link>
        </div>
      ) : (
        <ResetPasswordForm disabled={!configured || !user} />
      )}
    </AuthCard>
  );
}

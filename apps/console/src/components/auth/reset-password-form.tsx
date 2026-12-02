"use client";

import { useActionState } from "react";
import { resetPasswordAction } from "@/lib/auth/actions";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { FormAlert } from "./form-alert";
import { PasswordInput } from "./password-input";

interface ResetPasswordFormProps {
  disabled: boolean;
}

export function ResetPasswordForm({ disabled }: ResetPasswordFormProps) {
  const [state, formAction, isPending] = useActionState(resetPasswordAction, INITIAL_FORM_STATE);
  const isDisabled = disabled || isPending;

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}

      <PasswordInput
        id="reset-password-new"
        name="password"
        label="New password"
        autoComplete="new-password"
        required
        disabled={isDisabled}
        placeholder="At least 8 characters"
        hint="Must be at least 8 characters and include uppercase, lowercase, and a number."
        error={state.fieldErrors?.password}
      />

      <PasswordInput
        id="reset-password-confirm"
        name="confirmPassword"
        label="Confirm new password"
        autoComplete="new-password"
        required
        disabled={isDisabled}
        placeholder="Re-enter your new password"
        error={state.fieldErrors?.confirmPassword}
      />

      <button
        type="submit"
        disabled={isDisabled}
        className="w-full rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isPending ? "Updating password..." : "Update password"}
      </button>
    </form>
  );
}

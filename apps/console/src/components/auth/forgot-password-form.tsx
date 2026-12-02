"use client";

import { useActionState } from "react";
import { forgotPasswordAction } from "@/lib/auth/actions";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { FormAlert } from "./form-alert";
import { FormField } from "./form-field";

interface ForgotPasswordFormProps {
  disabled: boolean;
}

export function ForgotPasswordForm({ disabled }: ForgotPasswordFormProps) {
  const [state, formAction, isPending] = useActionState(forgotPasswordAction, INITIAL_FORM_STATE);
  const isDisabled = disabled || isPending;

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}

      {state.status === "success" && state.message && (
        <FormAlert variant="success" message={state.message} />
      )}

      <FormField
        id="forgot-password-email"
        name="email"
        label="Email address"
        type="email"
        autoComplete="email"
        required
        disabled={isDisabled}
        placeholder="you@company.com"
        error={state.fieldErrors?.email}
      />

      <button
        type="submit"
        disabled={isDisabled}
        className="w-full rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isPending ? "Sending recovery link..." : "Send recovery link"}
      </button>
    </form>
  );
}

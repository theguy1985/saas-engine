"use client";

import { useActionState } from "react";
import { signUpAction } from "@/lib/auth/actions";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { FormAlert } from "./form-alert";
import { FormField } from "./form-field";
import { PasswordInput } from "./password-input";

interface SignUpFormProps {
  disabled: boolean;
  nextPath?: string;
}

export function SignUpForm({ disabled, nextPath }: SignUpFormProps) {
  const [state, formAction, isPending] = useActionState(signUpAction, INITIAL_FORM_STATE);
  const isDisabled = disabled || isPending;

  if (state.status === "success" && state.requiresEmailConfirmation && state.message) {
    return (
      <div className="space-y-4">
        <FormAlert variant="success" message={state.message} />
        <p className="text-xs text-[var(--muted-foreground)]">
          In local development with Supabase Mailpit enabled, open the local inbox at{" "}
          <code className="rounded bg-[var(--muted)] px-1 py-0.5 font-mono">
            http://127.0.0.1:54324
          </code>{" "}
          to follow your confirmation link.
        </p>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {nextPath && <input type="hidden" name="next" value={nextPath} />}
      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}

      <FormField
        id="sign-up-display-name"
        name="displayName"
        label="Display name"
        type="text"
        autoComplete="name"
        required
        disabled={isDisabled}
        placeholder="Jane Doe"
        error={state.fieldErrors?.displayName}
      />

      <FormField
        id="sign-up-email"
        name="email"
        label="Email address"
        type="email"
        autoComplete="email"
        required
        disabled={isDisabled}
        placeholder="you@company.com"
        error={state.fieldErrors?.email}
      />

      <PasswordInput
        id="sign-up-password"
        name="password"
        label="Password"
        autoComplete="new-password"
        required
        disabled={isDisabled}
        placeholder="At least 8 characters"
        hint="Must be at least 8 characters and include uppercase, lowercase, and a number."
        error={state.fieldErrors?.password}
      />

      <button
        type="submit"
        disabled={isDisabled}
        className="w-full rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isPending ? "Creating account..." : "Create account"}
      </button>
    </form>
  );
}

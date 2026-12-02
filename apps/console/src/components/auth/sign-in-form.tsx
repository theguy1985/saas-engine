"use client";

import { useActionState } from "react";
import Link from "next/link";
import { signInAction } from "@/lib/auth/actions";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { FormAlert } from "./form-alert";
import { FormField } from "./form-field";
import { PasswordInput } from "./password-input";

interface SignInFormProps {
  nextPath: string;
  disabled: boolean;
  statusBanner?: string | null;
}

export function SignInForm({ nextPath, disabled, statusBanner }: SignInFormProps) {
  const [state, formAction, isPending] = useActionState(signInAction, INITIAL_FORM_STATE);
  const isDisabled = disabled || isPending;

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="next" value={nextPath} />

      {statusBanner && state.status === "idle" && (
        <FormAlert variant="info" message={statusBanner} />
      )}

      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}

      <FormField
        id="sign-in-email"
        name="email"
        label="Email address"
        type="email"
        autoComplete="email"
        required
        disabled={isDisabled}
        placeholder="you@company.com"
        error={state.fieldErrors?.email}
      />

      <div className="space-y-1.5">
        <PasswordInput
          id="sign-in-password"
          name="password"
          label="Password"
          autoComplete="current-password"
          required
          disabled={isDisabled}
          placeholder="Enter your password"
          error={state.fieldErrors?.password}
        />
        <div className="flex justify-end">
          <Link
            href="/auth/forgot-password"
            className="text-xs font-medium text-[var(--muted-foreground)] underline underline-offset-4 hover:text-[var(--foreground)]"
          >
            Forgot password?
          </Link>
        </div>
      </div>

      <button
        type="submit"
        disabled={isDisabled}
        className="w-full rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isPending ? "Signing in..." : "Sign in"}
      </button>
    </form>
  );
}

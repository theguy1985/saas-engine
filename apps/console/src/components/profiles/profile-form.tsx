"use client";

import { useActionState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { FormField } from "@/components/auth/form-field";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { updateProfileAction } from "@/lib/profiles/actions";

interface ProfileFormProps {
  initialDisplayName: string;
  initialAvatarUrl: string;
  disabled?: boolean;
}

export function ProfileForm({
  initialDisplayName,
  initialAvatarUrl,
  disabled = false,
}: ProfileFormProps) {
  const [state, formAction, isPending] = useActionState(updateProfileAction, INITIAL_FORM_STATE);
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
        id="profile-display-name"
        name="displayName"
        label="Display name"
        type="text"
        autoComplete="name"
        defaultValue={initialDisplayName}
        disabled={isDisabled}
        placeholder="Jane Doe"
        hint="Up to 120 characters. Leave blank to clear."
        error={state.fieldErrors?.displayName}
      />

      <FormField
        id="profile-avatar-url"
        name="avatarUrl"
        label="Avatar URL"
        type="url"
        autoComplete="url"
        defaultValue={initialAvatarUrl}
        disabled={isDisabled}
        placeholder="https://example.com/avatar.png"
        hint="Must be an http:// or https:// URL. Leave blank to clear."
        error={state.fieldErrors?.avatarUrl}
      />

      <button
        type="submit"
        disabled={isDisabled}
        className="inline-flex items-center justify-center rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isPending ? "Saving changes..." : "Save profile"}
      </button>
    </form>
  );
}

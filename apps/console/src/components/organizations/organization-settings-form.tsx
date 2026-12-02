"use client";

import { useActionState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { FormField } from "@/components/auth/form-field";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { updateOrganizationAction } from "@/lib/organizations/actions";

interface OrganizationSettingsFormProps {
  organizationId: string;
  initialName: string;
  initialSlug: string;
}

export function OrganizationSettingsForm({
  organizationId,
  initialName,
  initialSlug,
}: OrganizationSettingsFormProps) {
  const [state, formAction, isPending] = useActionState(
    updateOrganizationAction,
    INITIAL_FORM_STATE,
  );

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="currentSlug" value={initialSlug} />

      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}
      {state.status === "success" && state.message && (
        <FormAlert variant="success" message={state.message} />
      )}

      <FormField
        id="settings-org-name"
        name="name"
        label="Organization name"
        defaultValue={initialName}
        required
        disabled={isPending}
        error={state.fieldErrors?.name}
      />

      <FormField
        id="settings-org-slug"
        name="slug"
        label="Organization slug"
        defaultValue={initialSlug}
        required
        disabled={isPending}
        hint="Changing the slug updates the organization URL."
        error={state.fieldErrors?.slug}
      />

      <button
        type="submit"
        disabled={isPending}
        className="inline-flex items-center justify-center rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
      >
        {isPending ? "Saving changes..." : "Save organization"}
      </button>
    </form>
  );
}

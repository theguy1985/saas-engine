"use client";

import { useActionState, useState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { FormField } from "@/components/auth/form-field";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { deleteOrganizationAction } from "@/lib/organizations/actions";

interface DeleteOrganizationFormProps {
  organizationId: string;
  organizationSlug: string;
}

export function DeleteOrganizationForm({
  organizationId,
  organizationSlug,
}: DeleteOrganizationFormProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [state, formAction, isPending] = useActionState(
    deleteOrganizationAction,
    INITIAL_FORM_STATE,
  );

  if (!confirmOpen) {
    return (
      <button
        type="button"
        onClick={() => setConfirmOpen(true)}
        className="inline-flex items-center justify-center rounded-md border border-rose-300 bg-rose-50 px-3.5 py-2 text-sm font-medium text-rose-800 hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200 dark:hover:bg-rose-950"
      >
        Delete organization
      </button>
    );
  }

  return (
    <form
      action={formAction}
      className="space-y-4 rounded-md border border-rose-300 p-4 dark:border-rose-900/70"
      noValidate
    >
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="expectedSlug" value={organizationSlug} />

      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}

      <p className="text-sm text-[var(--muted-foreground)]">
        This permanently deletes the organization, its memberships, and pending invitations. Type{" "}
        <code className="rounded bg-[var(--muted)] px-1.5 py-0.5 font-mono text-xs text-[var(--foreground)]">
          {organizationSlug}
        </code>{" "}
        to confirm.
      </p>

      <FormField
        id="delete-confirm-slug"
        name="confirmSlug"
        label="Confirm organization slug"
        required
        disabled={isPending}
        placeholder={organizationSlug}
        error={state.fieldErrors?.confirmSlug}
      />

      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex items-center justify-center rounded-md bg-rose-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
        >
          {isPending ? "Deleting..." : "Confirm delete organization"}
        </button>
        <button
          type="button"
          onClick={() => setConfirmOpen(false)}
          disabled={isPending}
          className="inline-flex items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-sm font-medium hover:bg-[var(--muted)]"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

"use client";

import { useActionState, useState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { leaveOrganizationAction } from "@/lib/organizations/actions";

interface LeaveOrganizationButtonProps {
  organizationId: string;
  organizationSlug: string;
}

export function LeaveOrganizationButton({
  organizationId,
  organizationSlug,
}: LeaveOrganizationButtonProps) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, isPending] = useActionState(
    leaveOrganizationAction,
    INITIAL_FORM_STATE,
  );

  if (!confirming) {
    return (
      <div className="space-y-2">
        {state.status === "error" && state.message && (
          <FormAlert variant="error" message={state.message} />
        )}
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="inline-flex items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-sm font-medium hover:bg-[var(--muted)]"
        >
          Leave organization
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-md border border-[var(--border)] p-4">
      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}
      <p className="text-sm text-[var(--muted-foreground)]">
        Are you sure you want to leave this organization? You will lose access unless re-invited.
      </p>
      <div className="flex flex-wrap gap-2">
        <form action={formAction}>
          <input type="hidden" name="organizationId" value={organizationId} />
          <input type="hidden" name="organizationSlug" value={organizationSlug} />
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex items-center justify-center rounded-md bg-rose-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
          >
            {isPending ? "Leaving..." : "Confirm leave"}
          </button>
        </form>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          disabled={isPending}
          className="inline-flex items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-sm font-medium hover:bg-[var(--muted)]"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

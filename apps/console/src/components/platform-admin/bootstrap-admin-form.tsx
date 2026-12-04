"use client";

import { useActionState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { bootstrapPlatformAdminAction } from "@/lib/platform/admin-actions";

export function BootstrapAdminForm() {
  const [state, formAction, isPending] = useActionState(
    bootstrapPlatformAdminAction,
    INITIAL_FORM_STATE,
  );

  return (
    <form action={formAction} className="space-y-4">
      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}

      <button
        type="submit"
        disabled={isPending}
        className="inline-flex items-center justify-center rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
      >
        {isPending ? "Activating..." : "Activate administrator access"}
      </button>
    </form>
  );
}

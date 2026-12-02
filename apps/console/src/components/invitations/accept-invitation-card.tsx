"use client";

import { useActionState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { acceptInvitationAction } from "@/lib/organizations/actions";

interface AcceptInvitationCardProps {
  rawToken: string;
}

export function AcceptInvitationForm({ rawToken }: AcceptInvitationCardProps) {
  const [state, formAction, isPending] = useActionState(acceptInvitationAction, INITIAL_FORM_STATE);

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="token" value={rawToken} />

      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}

      <button
        type="submit"
        disabled={isPending}
        className="w-full rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
      >
        {isPending ? "Accepting invitation..." : "Accept invitation"}
      </button>
    </form>
  );
}

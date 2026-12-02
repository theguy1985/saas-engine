"use client";

import { useActionState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { FormField } from "@/components/auth/form-field";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { inviteMemberAction } from "@/lib/organizations/actions";
import {
  getAllowedInviteRoles,
  ROLE_LABELS,
  type OrganizationRole,
} from "@/lib/organizations/roles";

interface InviteMemberFormProps {
  organizationId: string;
  organizationSlug: string;
  actorRole: OrganizationRole;
}

export function InviteMemberForm({
  organizationId,
  organizationSlug,
  actorRole,
}: InviteMemberFormProps) {
  const [state, formAction, isPending] = useActionState(inviteMemberAction, INITIAL_FORM_STATE);
  const allowedRoles = getAllowedInviteRoles(actorRole);

  if (allowedRoles.length === 0) {
    return null;
  }

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="organizationSlug" value={organizationSlug} />

      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}
      {state.status === "success" && state.message && (
        <FormAlert variant="success" message={state.message} />
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <FormField
            id="invite-email"
            name="email"
            label="Invitee email"
            type="email"
            autoComplete="email"
            required
            disabled={isPending}
            placeholder="teammate@company.com"
            error={state.fieldErrors?.email}
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="invite-role"
            className="block text-sm font-medium text-[var(--foreground)]"
          >
            Role
          </label>
          <select
            id="invite-role"
            name="role"
            defaultValue="member"
            disabled={isPending}
            className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--foreground)] disabled:opacity-60"
          >
            {allowedRoles.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </select>
          {state.fieldErrors?.role && (
            <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
              {state.fieldErrors.role}
            </p>
          )}
        </div>
      </div>

      <button
        type="submit"
        disabled={isPending}
        className="inline-flex items-center justify-center rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
      >
        {isPending ? "Sending invitation..." : "Send invitation"}
      </button>
    </form>
  );
}

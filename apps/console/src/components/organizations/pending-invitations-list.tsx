"use client";

import { useActionState, useState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { revokeInvitationAction } from "@/lib/organizations/actions";
import { canRevokeInvitation, type OrganizationRole } from "@/lib/organizations/roles";
import type { OrganizationInvitationSummary } from "@/lib/organizations/server";
import { InvitationStatusBadge, RoleBadge } from "./role-badge";

interface PendingInvitationsListProps {
  organizationId: string;
  organizationSlug: string;
  actorRole: OrganizationRole;
  invitations: OrganizationInvitationSummary[];
}

export function PendingInvitationsList({
  organizationId,
  organizationSlug,
  actorRole,
  invitations,
}: PendingInvitationsListProps) {
  const [state, formAction, isPending] = useActionState(revokeInvitationAction, INITIAL_FORM_STATE);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);

  if (invitations.length === 0) {
    return (
      <p className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-4 text-sm text-[var(--muted-foreground)]">
        No invitations have been sent for this organization yet.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}
      {state.status === "success" && state.message && (
        <FormAlert variant="success" message={state.message} />
      )}

      <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--card)]">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="border-b border-[var(--border)] bg-[var(--muted)] text-xs uppercase tracking-wider text-[var(--muted-foreground)]">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">
                Email
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Role
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Status
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Expires
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {invitations.map((inv) => {
              const canRevoke =
                inv.effectiveStatus === "pending" && canRevokeInvitation(actorRole, inv.role);
              const isConfirming = confirmRevokeId === inv.id;

              return (
                <tr key={inv.id}>
                  <td className="px-4 py-3 font-mono text-xs">{inv.email}</td>
                  <td className="px-4 py-3">
                    <RoleBadge role={inv.role} />
                  </td>
                  <td className="px-4 py-3">
                    <InvitationStatusBadge status={inv.effectiveStatus} />
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">
                    {new Date(inv.expiresAt).toISOString().slice(0, 10)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {canRevoke && !isConfirming && (
                      <button
                        type="button"
                        onClick={() => setConfirmRevokeId(inv.id)}
                        className="rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-800 hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200"
                      >
                        Revoke
                      </button>
                    )}
                    {canRevoke && isConfirming && (
                      <div className="flex items-center justify-end gap-1.5">
                        <form action={formAction} onSubmit={() => setConfirmRevokeId(null)}>
                          <input type="hidden" name="organizationId" value={organizationId} />
                          <input type="hidden" name="organizationSlug" value={organizationSlug} />
                          <input type="hidden" name="invitationId" value={inv.id} />
                          <button
                            type="submit"
                            disabled={isPending}
                            className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                          >
                            Confirm revoke
                          </button>
                        </form>
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeId(null)}
                          className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--muted)]"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

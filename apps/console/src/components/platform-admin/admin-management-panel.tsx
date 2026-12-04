"use client";

import { useActionState, useState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { FormField } from "@/components/auth/form-field";
import { INITIAL_FORM_STATE, type FormActionState } from "@/lib/forms";
import { grantPlatformAdminAction, managePlatformAdminAction } from "@/lib/platform/admin-actions";
import { PLATFORM_ADMIN_ROLE_LABELS } from "@/lib/platform/admin-permissions";
import type { AdminAdministratorSummary } from "@/lib/platform/contracts";

interface AdminRowProps {
  admin: AdminAdministratorSummary;
  currentUserId: string;
}

function AdminRowControls({ admin, currentUserId }: AdminRowProps) {
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [state, formAction, isPending] = useActionState(
    async (prevState: FormActionState, formData: FormData) => {
      const result = await managePlatformAdminAction(prevState, formData);
      setConfirmRevoke(false);
      return result;
    },
    INITIAL_FORM_STATE,
  );
  const isSelf = admin.userId === currentUserId;

  return (
    <tr className="border-t border-[var(--border)]">
      <td className="px-4 py-3">
        <p className="font-medium text-[var(--foreground)]">
          {admin.displayName ?? admin.email}
          {isSelf && <span className="ml-1.5 text-xs text-[var(--muted-foreground)]">(You)</span>}
        </p>
        <p className="font-mono text-xs text-[var(--muted-foreground)]">{admin.email}</p>
        {state.status === "error" && state.message && (
          <p className="mt-1 text-xs text-rose-600 dark:text-rose-400" role="alert">
            {state.message}
          </p>
        )}
      </td>
      <td className="px-4 py-3 text-xs font-medium">{PLATFORM_ADMIN_ROLE_LABELS[admin.role]}</td>
      <td className="px-4 py-3 text-xs capitalize">{admin.status}</td>
      <td className="px-4 py-3 text-right">
        <form action={formAction} className="inline-flex flex-wrap items-center justify-end gap-2">
          <input type="hidden" name="adminId" value={admin.id} />

          {admin.status === "active" ? (
            <>
              <input
                type="hidden"
                name="nextRole"
                value={admin.role === "super_admin" ? "operator" : "super_admin"}
              />
              <button
                type="submit"
                name="operation"
                value="set_role"
                disabled={isPending}
                className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--muted)] disabled:opacity-50"
              >
                {admin.role === "super_admin" ? "Set operator" : "Promote super_admin"}
              </button>

              {!confirmRevoke ? (
                <button
                  type="button"
                  onClick={() => setConfirmRevoke(true)}
                  disabled={isPending}
                  className="rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-800 hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200"
                >
                  Revoke
                </button>
              ) : (
                <>
                  <button
                    type="submit"
                    name="operation"
                    value="revoke"
                    disabled={isPending}
                    className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    Confirm revoke
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRevoke(false)}
                    className="rounded-md border border-[var(--border)] px-2 py-1 text-xs"
                  >
                    Cancel
                  </button>
                </>
              )}
            </>
          ) : (
            <button
              type="submit"
              name="operation"
              value="reactivate"
              disabled={isPending}
              className="rounded-md bg-[var(--primary)] px-2.5 py-1 text-xs font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
            >
              Reactivate
            </button>
          )}
        </form>
      </td>
    </tr>
  );
}

interface AdminManagementPanelProps {
  administrators: AdminAdministratorSummary[];
  currentUserId: string;
}

export function AdminManagementPanel({ administrators, currentUserId }: AdminManagementPanelProps) {
  const [grantState, grantAction, grantPending] = useActionState(
    grantPlatformAdminAction,
    INITIAL_FORM_STATE,
  );

  return (
    <div className="space-y-8">
      <section className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6">
        <h2 className="text-base font-semibold">Grant Platform Administrator Access</h2>
        <p className="mt-1 text-sm text-[var(--muted-foreground)]">
          Grant database-backed platform administration access to an existing verified user account.
        </p>

        <form action={grantAction} className="mt-4 max-w-md space-y-4" noValidate>
          {grantState.status === "error" && grantState.message && (
            <FormAlert variant="error" message={grantState.message} />
          )}
          {grantState.status === "success" && grantState.message && (
            <FormAlert variant="success" message={grantState.message} />
          )}

          <FormField
            id="grant-admin-email"
            name="email"
            type="email"
            label="Verified user email"
            placeholder="operator@example.com"
            required
            disabled={grantPending}
            error={grantState.fieldErrors?.email}
          />

          <div className="space-y-1.5">
            <label
              htmlFor="grant-admin-role"
              className="block text-sm font-medium text-[var(--foreground)]"
            >
              Role
            </label>
            <select
              id="grant-admin-role"
              name="role"
              defaultValue="operator"
              disabled={grantPending}
              className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
            >
              <option value="operator">Operator (catalog read + tenant access)</option>
              <option value="super_admin">Super Admin (full catalog + admin management)</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={grantPending}
            className="inline-flex items-center justify-center rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
          >
            {grantPending ? "Granting..." : "Grant administrator"}
          </button>
        </form>
      </section>

      <section className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--card)]">
        <div className="border-b border-[var(--border)] px-4 py-3">
          <h2 className="text-base font-semibold">Platform Administrators</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[var(--muted)]/50 text-xs text-[var(--muted-foreground)]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Administrator</th>
                <th className="px-4 py-2.5 font-medium">Role</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {administrators.map((admin) => (
                <AdminRowControls key={admin.id} admin={admin} currentUserId={currentUserId} />
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

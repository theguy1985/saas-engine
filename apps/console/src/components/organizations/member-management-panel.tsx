"use client";

import { useActionState, useState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { removeMemberAction, updateMemberRoleAction } from "@/lib/organizations/actions";
import {
  canManageMemberRoles,
  canRemoveMember,
  type OrganizationRole,
} from "@/lib/organizations/roles";
import type { OrganizationMemberSummary } from "@/lib/organizations/server";
import { LeaveOrganizationButton } from "./leave-organization-button";
import { RoleBadge } from "./role-badge";

interface MemberManagementPanelProps {
  organizationId: string;
  organizationSlug: string;
  currentUserId: string;
  actorRole: OrganizationRole;
  members: OrganizationMemberSummary[];
}

export function MemberManagementPanel({
  organizationId,
  organizationSlug,
  currentUserId,
  actorRole,
  members,
}: MemberManagementPanelProps) {
  const [roleState, roleAction, rolePending] = useActionState(
    updateMemberRoleAction,
    INITIAL_FORM_STATE,
  );
  const [removeState, removeAction, removePending] = useActionState(
    removeMemberAction,
    INITIAL_FORM_STATE,
  );
  const [confirmRemoveUserId, setConfirmRemoveUserId] = useState<string | null>(null);

  const canChangeRoles = canManageMemberRoles(actorRole);
  const ownerCount = members.filter((member) => member.role === "owner").length;

  return (
    <div className="space-y-4">
      {roleState.status === "error" && roleState.message && (
        <FormAlert variant="error" message={roleState.message} />
      )}
      {roleState.status === "success" && roleState.message && (
        <FormAlert variant="success" message={roleState.message} />
      )}
      {removeState.status === "error" && removeState.message && (
        <FormAlert variant="error" message={removeState.message} />
      )}
      {removeState.status === "success" && removeState.message && (
        <FormAlert variant="success" message={removeState.message} />
      )}

      <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--card)]">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="border-b border-[var(--border)] bg-[var(--muted)] text-xs uppercase tracking-wider text-[var(--muted-foreground)]">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">
                Member
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Role
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Joined
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {members.map((member) => {
              const isSelf = member.userId === currentUserId;
              const isLastOwner = member.role === "owner" && ownerCount <= 1;
              const showRemove = !isSelf && canRemoveMember(actorRole, member.role, false);
              const isConfirmingRemove = confirmRemoveUserId === member.userId;

              return (
                <tr key={member.userId}>
                  <td className="px-4 py-3">
                    <div className="flex flex-col">
                      <span className="font-medium text-[var(--foreground)]">
                        {member.displayName ?? "Unnamed Member"}
                        {isSelf && (
                          <span className="ml-1.5 text-xs text-[var(--muted-foreground)]">
                            (You)
                          </span>
                        )}
                      </span>
                      <span className="font-mono text-xs text-[var(--muted-foreground)]">
                        {member.userId}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <RoleBadge role={member.role} />
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">
                    {new Date(member.joinedAt).toISOString().slice(0, 10)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {canChangeRoles && member.role === "member" && (
                        <form action={roleAction}>
                          <input type="hidden" name="organizationId" value={organizationId} />
                          <input type="hidden" name="organizationSlug" value={organizationSlug} />
                          <input type="hidden" name="targetUserId" value={member.userId} />
                          <input type="hidden" name="role" value="admin" />
                          <button
                            type="submit"
                            disabled={rolePending}
                            className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--muted)] disabled:opacity-50"
                          >
                            Promote to admin
                          </button>
                        </form>
                      )}

                      {canChangeRoles && member.role === "admin" && (
                        <>
                          <form action={roleAction}>
                            <input type="hidden" name="organizationId" value={organizationId} />
                            <input type="hidden" name="organizationSlug" value={organizationSlug} />
                            <input type="hidden" name="targetUserId" value={member.userId} />
                            <input type="hidden" name="role" value="member" />
                            <button
                              type="submit"
                              disabled={rolePending}
                              className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--muted)] disabled:opacity-50"
                            >
                              Demote to member
                            </button>
                          </form>
                          <form action={roleAction}>
                            <input type="hidden" name="organizationId" value={organizationId} />
                            <input type="hidden" name="organizationSlug" value={organizationSlug} />
                            <input type="hidden" name="targetUserId" value={member.userId} />
                            <input type="hidden" name="role" value="owner" />
                            <button
                              type="submit"
                              disabled={rolePending}
                              className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--muted)] disabled:opacity-50"
                            >
                              Make owner
                            </button>
                          </form>
                        </>
                      )}

                      {canChangeRoles && member.role === "owner" && !isLastOwner && (
                        <form action={roleAction}>
                          <input type="hidden" name="organizationId" value={organizationId} />
                          <input type="hidden" name="organizationSlug" value={organizationSlug} />
                          <input type="hidden" name="targetUserId" value={member.userId} />
                          <input type="hidden" name="role" value="admin" />
                          <button
                            type="submit"
                            disabled={rolePending}
                            className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--muted)] disabled:opacity-50"
                          >
                            Demote to admin
                          </button>
                        </form>
                      )}

                      {showRemove && !isLastOwner && !isConfirmingRemove && (
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveUserId(member.userId)}
                          className="rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-800 hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200"
                        >
                          Remove
                        </button>
                      )}

                      {showRemove && isConfirmingRemove && (
                        <div className="flex items-center gap-1.5">
                          <form action={removeAction} onSubmit={() => setConfirmRemoveUserId(null)}>
                            <input type="hidden" name="organizationId" value={organizationId} />
                            <input type="hidden" name="organizationSlug" value={organizationSlug} />
                            <input type="hidden" name="targetUserId" value={member.userId} />
                            <button
                              type="submit"
                              disabled={removePending}
                              className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                            >
                              Confirm remove
                            </button>
                          </form>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveUserId(null)}
                            className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--muted)]"
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      {isSelf && !isLastOwner && (
                        <LeaveOrganizationButton
                          organizationId={organizationId}
                          organizationSlug={organizationSlug}
                        />
                      )}

                      {isSelf && isLastOwner && (
                        <span className="text-xs text-[var(--muted-foreground)]">
                          Last owner protected
                        </span>
                      )}
                    </div>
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

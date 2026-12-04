"use client";

import { useActionState, useState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { INITIAL_FORM_STATE, type FormActionState } from "@/lib/forms";
import { setOrganizationProductAccessAction } from "@/lib/platform/admin-actions";
import type {
  CatalogProductStatus,
  OrganizationProductAccessStatus,
} from "@/lib/platform/contracts";

interface OrgAccessControlsProps {
  organizationId: string;
  productId: string;
  productName: string;
  moduleId: string;
  productStatus: CatalogProductStatus;
  currentAccessStatus: OrganizationProductAccessStatus | null;
  enabledAt: string | null;
  suspendedAt: string | null;
  revokedAt: string | null;
}

export function OrgAccessControls({
  organizationId,
  productId,
  productName,
  moduleId,
  productStatus,
  currentAccessStatus,
  enabledAt,
  suspendedAt,
  revokedAt,
}: OrgAccessControlsProps) {
  const [confirmAction, setConfirmAction] = useState<"suspended" | "revoked" | null>(null);
  const [state, formAction, isPending] = useActionState(
    async (prevState: FormActionState, formData: FormData) => {
      const result = await setOrganizationProductAccessAction(prevState, formData);
      setConfirmAction(null);
      return result;
    },
    INITIAL_FORM_STATE,
  );

  const canEnable = productStatus === "published" && currentAccessStatus !== "enabled";
  const canSuspend = currentAccessStatus === "enabled";
  const canRevoke = currentAccessStatus === "enabled" || currentAccessStatus === "suspended";

  return (
    <div
      data-testid={`admin-org-access-${moduleId}`}
      className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--card)] p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">{productName}</h3>
          <p className="font-mono text-xs text-[var(--muted-foreground)]">
            {moduleId} · catalog: {productStatus}
          </p>
        </div>
        <span
          data-testid={`admin-org-access-status-${moduleId}`}
          className="rounded-full border border-[var(--border)] px-2.5 py-0.5 text-xs font-medium capitalize"
        >
          {currentAccessStatus ?? "not enabled"}
        </span>
      </div>

      <div className="flex flex-wrap gap-4 text-xs text-[var(--muted-foreground)]">
        {enabledAt && <span>Enabled: {new Date(enabledAt).toISOString().slice(0, 10)}</span>}
        {suspendedAt && <span>Suspended: {new Date(suspendedAt).toISOString().slice(0, 10)}</span>}
        {revokedAt && <span>Revoked: {new Date(revokedAt).toISOString().slice(0, 10)}</span>}
      </div>

      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} className="px-3 py-2 text-xs" />
      )}
      {state.status === "success" && state.message && (
        <FormAlert variant="success" message={state.message} className="px-3 py-2 text-xs" />
      )}

      <form action={formAction} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="organizationId" value={organizationId} />
        <input type="hidden" name="productId" value={productId} />

        {canEnable && (
          <button
            type="submit"
            name="targetStatus"
            value="enabled"
            disabled={isPending}
            className="inline-flex items-center justify-center rounded-md bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
          >
            {currentAccessStatus === null ? "Enable access" : "Re-enable access"}
          </button>
        )}

        {canSuspend && confirmAction !== "suspended" && (
          <button
            type="button"
            disabled={isPending}
            onClick={() => setConfirmAction("suspended")}
            className="inline-flex items-center justify-center rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-200"
          >
            Suspend access
          </button>
        )}

        {canSuspend && confirmAction === "suspended" && (
          <div className="flex items-center gap-2">
            <button
              type="submit"
              name="targetStatus"
              value="suspended"
              disabled={isPending}
              className="inline-flex items-center justify-center rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50"
            >
              Confirm suspend
            </button>
            <button
              type="button"
              onClick={() => setConfirmAction(null)}
              className="rounded-md border border-[var(--border)] px-2.5 py-1.5 text-xs"
            >
              Cancel
            </button>
          </div>
        )}

        {canRevoke && confirmAction !== "revoked" && (
          <button
            type="button"
            disabled={isPending}
            onClick={() => setConfirmAction("revoked")}
            className="inline-flex items-center justify-center rounded-md border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200"
          >
            Revoke access
          </button>
        )}

        {canRevoke && confirmAction === "revoked" && (
          <div className="flex items-center gap-2">
            <button
              type="submit"
              name="targetStatus"
              value="revoked"
              disabled={isPending}
              className="inline-flex items-center justify-center rounded-md bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
            >
              Confirm revoke
            </button>
            <button
              type="button"
              onClick={() => setConfirmAction(null)}
              className="rounded-md border border-[var(--border)] px-2.5 py-1.5 text-xs"
            >
              Cancel
            </button>
          </div>
        )}
      </form>
    </div>
  );
}

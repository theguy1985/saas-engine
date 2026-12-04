"use client";

import { useActionState, useState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { FormField } from "@/components/auth/form-field";
import { INITIAL_FORM_STATE, type FormActionState } from "@/lib/forms";
import { savePlatformProductAction } from "@/lib/platform/admin-actions";
import type { CatalogProductStatus } from "@/lib/platform/contracts";
import { cn } from "@/lib/utils";

interface CatalogProductFormProps {
  moduleId: string;
  initialName: string;
  initialDescription: string | null;
  currentStatus: CatalogProductStatus | null;
}

export function CatalogProductForm({
  moduleId,
  initialName,
  initialDescription,
  currentStatus,
}: CatalogProductFormProps) {
  const [confirmRetire, setConfirmRetire] = useState(false);
  const [state, formAction, isPending] = useActionState(
    async (prevState: FormActionState, formData: FormData) => {
      const result = await savePlatformProductAction(prevState, formData);
      setConfirmRetire(false);
      return result;
    },
    INITIAL_FORM_STATE,
  );

  const isRetired = currentStatus === "retired";

  return (
    <div className="space-y-6">
      <form action={formAction} className="space-y-4" noValidate>
        <input type="hidden" name="moduleId" value={moduleId} />

        {state.status === "error" && state.message && (
          <FormAlert variant="error" message={state.message} />
        )}
        {state.status === "success" && state.message && (
          <FormAlert variant="success" message={state.message} />
        )}

        <FormField
          id="catalog-product-name"
          name="name"
          label="Catalog display name"
          defaultValue={initialName}
          required
          disabled={isPending || isRetired}
          error={state.fieldErrors?.name}
        />

        <div className="space-y-1.5">
          <label
            htmlFor="catalog-product-description"
            className="block text-sm font-medium text-[var(--foreground)]"
          >
            Catalog description
          </label>
          <textarea
            id="catalog-product-description"
            name="description"
            rows={3}
            defaultValue={initialDescription ?? ""}
            disabled={isPending || isRetired}
            aria-invalid={Boolean(state.fieldErrors?.description)}
            className={cn(
              "w-full rounded-md border bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)] disabled:opacity-50",
              state.fieldErrors?.description ? "border-rose-500" : "border-[var(--border)]",
            )}
          />
          {state.fieldErrors?.description && (
            <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
              {state.fieldErrors.description}
            </p>
          )}
        </div>

        {!isRetired ? (
          <div className="flex flex-wrap items-center gap-2">
            {(currentStatus === null || currentStatus === "draft") && (
              <button
                type="submit"
                name="targetStatus"
                value="draft"
                disabled={isPending}
                className="inline-flex items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] px-3.5 py-2 text-sm font-medium hover:bg-[var(--muted)] disabled:opacity-50"
              >
                Save draft
              </button>
            )}

            <button
              type="submit"
              name="targetStatus"
              value="published"
              disabled={isPending}
              className="inline-flex items-center justify-center rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
            >
              {currentStatus === "published" ? "Update published product" : "Publish product"}
            </button>

            {currentStatus !== null && !confirmRetire && (
              <button
                type="button"
                onClick={() => setConfirmRetire(true)}
                disabled={isPending}
                className="inline-flex items-center justify-center rounded-md border border-rose-300 bg-rose-50 px-3.5 py-2 text-sm font-medium text-rose-800 hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200 dark:hover:bg-rose-950"
              >
                Retire product
              </button>
            )}

            {currentStatus !== null && confirmRetire && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-rose-300 px-3 py-2 dark:border-rose-900/70">
                <span className="text-xs text-rose-700 dark:text-rose-300">
                  Retiring permanently removes customer visibility:
                </span>
                <button
                  type="submit"
                  name="targetStatus"
                  value="retired"
                  disabled={isPending}
                  className="inline-flex items-center justify-center rounded-md bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  Confirm retire
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRetire(false)}
                  disabled={isPending}
                  className="inline-flex items-center justify-center rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--muted)]"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        ) : (
          <p className="text-sm text-[var(--muted-foreground)]">
            This catalog product is retired and cannot be republished or reverted.
          </p>
        )}
      </form>
    </div>
  );
}

"use client";

import { useActionState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { changeProjectStatusAction } from "@/lib/projects/actions";
import type { ProjectStatus } from "@/lib/projects/roles";

interface ProjectStatusControlsProps {
  projectId: string;
  currentStatus: ProjectStatus;
  canManageStatus: boolean;
}

export function ProjectStatusControls({
  projectId,
  currentStatus,
  canManageStatus,
}: ProjectStatusControlsProps) {
  const [state, formAction, isPending] = useActionState(
    changeProjectStatusAction,
    INITIAL_FORM_STATE,
  );

  if (!canManageStatus) {
    return (
      <p
        className="text-sm leading-relaxed text-[var(--muted-foreground)]"
        data-testid="project-lifecycle-restricted-note"
      >
        Only organization owners and admins can archive or restore projects. Permanent deletion is
        disabled.
      </p>
    );
  }

  const nextStatus: ProjectStatus = currentStatus === "active" ? "archived" : "active";
  const buttonLabel = currentStatus === "active" ? "Archive project" : "Restore project";
  const pendingLabel = currentStatus === "active" ? "Archiving..." : "Restoring...";

  return (
    <div className="space-y-4">
      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}
      {state.status === "success" && state.message && (
        <FormAlert variant="success" message={state.message} />
      )}

      <p className="text-sm leading-relaxed text-[var(--muted-foreground)]">
        {currentStatus === "active"
          ? "Archiving marks this project inactive without destroying its history or records. Permanent deletion is disabled."
          : "Restoring returns this project to active status inside the organization."}
      </p>

      <form action={formAction}>
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="targetStatus" value={nextStatus} />
        <button
          type="submit"
          disabled={isPending}
          className={
            currentStatus === "active"
              ? "inline-flex items-center justify-center rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2 text-sm font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-200 dark:hover:bg-amber-950"
              : "inline-flex items-center justify-center rounded-md bg-[var(--primary)] px-3.5 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
          }
        >
          {isPending ? pendingLabel : buttonLabel}
        </button>
      </form>
    </div>
  );
}

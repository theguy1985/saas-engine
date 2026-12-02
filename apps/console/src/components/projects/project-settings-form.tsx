"use client";

import { useActionState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { FormField } from "@/components/auth/form-field";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { updateProjectAction } from "@/lib/projects/actions";
import { cn } from "@/lib/utils";

interface ProjectSettingsFormProps {
  projectId: string;
  initialName: string;
  initialSlug: string;
  initialDescription: string | null;
}

export function ProjectSettingsForm({
  projectId,
  initialName,
  initialSlug,
  initialDescription,
}: ProjectSettingsFormProps) {
  const [state, formAction, isPending] = useActionState(updateProjectAction, INITIAL_FORM_STATE);

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <input type="hidden" name="projectId" value={projectId} />

      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}
      {state.status === "success" && state.message && (
        <FormAlert variant="success" message={state.message} />
      )}

      <FormField
        id="project-settings-name"
        name="name"
        label="Project name"
        defaultValue={initialName}
        required
        disabled={isPending}
        error={state.fieldErrors?.name}
      />

      <FormField
        id="project-settings-slug"
        name="slug"
        label="Project slug"
        defaultValue={initialSlug}
        required
        disabled={isPending}
        error={state.fieldErrors?.slug}
        hint="Unique within this organization. Changing the slug updates the project URL."
      />

      <div className="space-y-1.5">
        <label
          htmlFor="project-settings-description"
          className="block text-sm font-medium text-[var(--foreground)]"
        >
          Description
        </label>
        <textarea
          id="project-settings-description"
          name="description"
          rows={3}
          defaultValue={initialDescription ?? ""}
          placeholder="Add a description for this project."
          disabled={isPending}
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

      <button
        type="submit"
        disabled={isPending}
        className="inline-flex items-center justify-center rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
      >
        {isPending ? "Saving changes..." : "Save project"}
      </button>
    </form>
  );
}

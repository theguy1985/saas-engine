"use client";

import { useActionState, useState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { createProjectAction } from "@/lib/projects/actions";
import { generateProjectSlug, projectSlugSchema } from "@/lib/projects/schemas";
import { cn } from "@/lib/utils";

export function CreateProjectForm() {
  const [state, formAction, isPending] = useActionState(createProjectAction, INITIAL_FORM_STATE);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);

  const trimmedSlug = slug.trim();
  const isValidSlug =
    trimmedSlug.length === 0 ? null : projectSlugSchema.safeParse(trimmedSlug).success;

  function handleNameChange(nextName: string) {
    setName(nextName);
    if (!slugManuallyEdited) {
      setSlug(generateProjectSlug(nextName));
    }
  }

  function handleSlugChange(nextSlug: string) {
    setSlugManuallyEdited(true);
    setSlug(nextSlug.toLowerCase());
  }

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {state.status === "error" && state.message && (
        <FormAlert variant="error" message={state.message} />
      )}

      <div className="space-y-1.5">
        <label
          htmlFor="project-name"
          className="block text-sm font-medium text-[var(--foreground)]"
        >
          Project name
        </label>
        <input
          id="project-name"
          name="name"
          type="text"
          value={name}
          onChange={(event) => handleNameChange(event.target.value)}
          placeholder="Customer Portal"
          required
          disabled={isPending}
          aria-invalid={Boolean(state.fieldErrors?.name)}
          className={cn(
            "w-full rounded-md border bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)] disabled:opacity-50",
            state.fieldErrors?.name ? "border-rose-500" : "border-[var(--border)]",
          )}
        />
        {state.fieldErrors?.name && (
          <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
            {state.fieldErrors.name}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="project-slug"
          className="block text-sm font-medium text-[var(--foreground)]"
        >
          Project slug
        </label>
        <input
          id="project-slug"
          name="slug"
          type="text"
          value={slug}
          onChange={(event) => handleSlugChange(event.target.value)}
          placeholder="customer-portal"
          required
          disabled={isPending}
          aria-invalid={Boolean(state.fieldErrors?.slug)}
          className={cn(
            "w-full rounded-md border bg-[var(--background)] px-3 py-2 font-mono text-sm text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)] disabled:opacity-50",
            state.fieldErrors?.slug ? "border-rose-500" : "border-[var(--border)]",
          )}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted-foreground)]">
          <span>Scoped URL identifier within your active organization.</span>
          {isValidSlug === false && (
            <span className="text-rose-600 dark:text-rose-400">
              Use lowercase letters, numbers, and single hyphens (2–63 chars)
            </span>
          )}
        </div>
        {state.fieldErrors?.slug && (
          <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
            {state.fieldErrors.slug}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="project-description"
          className="block text-sm font-medium text-[var(--foreground)]"
        >
          Description <span className="font-normal text-[var(--muted-foreground)]">(optional)</span>
        </label>
        <textarea
          id="project-description"
          name="description"
          rows={3}
          placeholder="Concise summary of what this project delivers."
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
        {isPending ? "Creating project..." : "Create project"}
      </button>
    </form>
  );
}

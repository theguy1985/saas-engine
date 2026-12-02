"use client";

import { useActionState, useEffect, useState } from "react";
import { FormAlert } from "@/components/auth/form-alert";
import { INITIAL_FORM_STATE } from "@/lib/forms";
import { createOrganizationAction } from "@/lib/organizations/actions";
import { generateOrganizationSlug, organizationSlugSchema } from "@/lib/organizations/schemas";
import { cn } from "@/lib/utils";

type SlugAvailabilityState = "idle" | "checking" | "available" | "taken" | "invalid";

export function CreateOrganizationForm() {
  const [state, formAction, isPending] = useActionState(
    createOrganizationAction,
    INITIAL_FORM_STATE,
  );
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [remoteAvailability, setRemoteAvailability] = useState<{
    slug: string;
    state: "available" | "taken" | "unknown";
  } | null>(null);

  const trimmedSlug = slug.trim();
  const isValidSlug =
    trimmedSlug.length > 0 && organizationSlugSchema.safeParse(trimmedSlug).success;

  useEffect(() => {
    if (!isValidSlug) {
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/organizations/slug-availability?slug=${encodeURIComponent(trimmedSlug)}`,
          { signal: controller.signal },
        );
        if (!res.ok) {
          setRemoteAvailability({ slug: trimmedSlug, state: "unknown" });
          return;
        }
        const json = (await res.json()) as { available?: boolean };
        setRemoteAvailability({
          slug: trimmedSlug,
          state: json.available ? "available" : "taken",
        });
      } catch {
        if (!controller.signal.aborted) {
          setRemoteAvailability({ slug: trimmedSlug, state: "unknown" });
        }
      }
    }, 250);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [isValidSlug, trimmedSlug]);

  let availability: SlugAvailabilityState = "idle";
  if (trimmedSlug.length > 0) {
    if (!isValidSlug) {
      availability = "invalid";
    } else if (remoteAvailability?.slug === trimmedSlug) {
      availability = remoteAvailability.state === "unknown" ? "idle" : remoteAvailability.state;
    } else {
      availability = "checking";
    }
  }

  function handleNameChange(nextName: string) {
    setName(nextName);
    if (!slugManuallyEdited) {
      setSlug(generateOrganizationSlug(nextName));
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
        <label htmlFor="org-name" className="block text-sm font-medium text-[var(--foreground)]">
          Organization name
        </label>
        <input
          id="org-name"
          name="name"
          type="text"
          value={name}
          onChange={(event) => handleNameChange(event.target.value)}
          required
          disabled={isPending}
          placeholder="Acme Corporation"
          aria-invalid={state.fieldErrors?.name ? true : undefined}
          className={cn(
            "w-full rounded-md border bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--foreground)] disabled:opacity-60",
            state.fieldErrors?.name
              ? "border-rose-500 dark:border-rose-500"
              : "border-[var(--border)]",
          )}
        />
        {state.fieldErrors?.name && (
          <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
            {state.fieldErrors.name}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <label htmlFor="org-slug" className="block text-sm font-medium text-[var(--foreground)]">
          Organization slug
        </label>
        <input
          id="org-slug"
          name="slug"
          type="text"
          value={slug}
          onChange={(event) => handleSlugChange(event.target.value)}
          required
          disabled={isPending}
          placeholder="acme-corporation"
          aria-invalid={state.fieldErrors?.slug ? true : undefined}
          className={cn(
            "w-full rounded-md border bg-[var(--background)] px-3 py-2 font-mono text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--foreground)] disabled:opacity-60",
            state.fieldErrors?.slug
              ? "border-rose-500 dark:border-rose-500"
              : "border-[var(--border)]",
          )}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-[var(--muted-foreground)]">
            Lowercase letters, numbers, and single hyphens (2–63 chars).
          </span>
          {availability === "checking" && (
            <span className="text-[var(--muted-foreground)]">Checking availability...</span>
          )}
          {availability === "available" && (
            <span className="font-medium text-emerald-700 dark:text-emerald-400">
              Slug is available
            </span>
          )}
          {availability === "taken" && (
            <span className="font-medium text-rose-600 dark:text-rose-400">
              Slug is already taken
            </span>
          )}
          {availability === "invalid" && (
            <span className="text-amber-700 dark:text-amber-400">Invalid slug format</span>
          )}
        </div>
        {state.fieldErrors?.slug && (
          <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
            {state.fieldErrors.slug}
          </p>
        )}
      </div>

      <button
        type="submit"
        disabled={isPending}
        className="inline-flex items-center justify-center rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isPending ? "Creating organization..." : "Create organization"}
      </button>
    </form>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ChangeEvent } from "react";
import { Building2, ChevronsUpDown, Loader2, Plus } from "lucide-react";
import { FormAlert } from "@/components/auth/form-alert";
import { RoleBadge } from "@/components/organizations/role-badge";
import { selectActiveOrganizationAction } from "@/lib/organizations/actions";
import type { OrganizationSummaryItem } from "@/lib/organizations/active-organization";

interface OrganizationSwitcherProps {
  activeOrganization: OrganizationSummaryItem | null;
  organizations: OrganizationSummaryItem[];
  onNavigate?: () => void;
}

export function OrganizationSwitcher({
  activeOrganization,
  organizations,
  onNavigate,
}: OrganizationSwitcherProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [pendingOrganizationId, setPendingOrganizationId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fallbackOrganization = organizations[0];
  if (!fallbackOrganization) {
    return (
      <section
        aria-label="Active organization"
        data-testid="organization-switcher-empty"
        className="mx-3 mt-3 rounded-lg border border-dashed border-[var(--border)] bg-[var(--background)] p-3 text-xs"
      >
        <div className="flex items-center gap-2 font-medium text-[var(--foreground)]">
          <Building2 className="h-3.5 w-3.5 text-[var(--muted-foreground)]" aria-hidden="true" />
          <span>No active organization</span>
        </div>
        <p className="mt-1 leading-relaxed text-[var(--muted-foreground)]">
          Create or join an organization to choose your active workspace context.
        </p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <Link
            href="/organizations/new"
            onClick={onNavigate}
            className="inline-flex items-center gap-1 rounded-md bg-[var(--primary)] px-2.5 py-1.5 font-medium text-[var(--primary-foreground)] hover:opacity-90"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            <span>Create organization</span>
          </Link>
          <Link
            href="/organizations"
            onClick={onNavigate}
            className="inline-flex items-center rounded-md border border-[var(--border)] px-2.5 py-1.5 font-medium text-[var(--foreground)] hover:bg-[var(--muted)]"
          >
            View all
          </Link>
        </div>
      </section>
    );
  }

  const displayedOrganizationId =
    pendingOrganizationId ?? activeOrganization?.id ?? fallbackOrganization.id;
  const displayedOrganization =
    organizations.find((organization) => organization.id === displayedOrganizationId) ??
    activeOrganization ??
    fallbackOrganization;

  function handleOrganizationChange(event: ChangeEvent<HTMLSelectElement>): void {
    const nextOrganizationId = event.target.value;
    if (!nextOrganizationId || nextOrganizationId === displayedOrganizationId) {
      return;
    }

    setErrorMessage(null);
    setPendingOrganizationId(nextOrganizationId);

    startTransition(async () => {
      try {
        const result = await selectActiveOrganizationAction(nextOrganizationId);
        if (!result.ok) {
          setPendingOrganizationId(null);
          setErrorMessage(result.error);
          return;
        }

        setPendingOrganizationId(null);
        router.refresh();
      } catch {
        setPendingOrganizationId(null);
        setErrorMessage("Unable to switch active organization.");
      }
    });
  }

  return (
    <section
      aria-label="Active organization"
      aria-busy={isPending}
      data-testid="organization-switcher"
      className="mx-3 mt-3 space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--background)] p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor="active-organization-select"
          className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]"
        >
          Active organization
        </label>
        <RoleBadge role={displayedOrganization.role} />
      </div>

      <div className="relative">
        <select
          id="active-organization-select"
          name="organizationId"
          aria-label="Active organization"
          value={displayedOrganizationId}
          onChange={handleOrganizationChange}
          disabled={isPending}
          className="w-full appearance-none rounded-md border border-[var(--border)] bg-[var(--card)] py-1.5 pl-2.5 pr-8 text-xs font-medium text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)] disabled:cursor-wait disabled:opacity-70"
        >
          {organizations.map((organization) => (
            <option key={organization.id} value={organization.id}>
              {organization.name} ({organization.role})
            </option>
          ))}
        </select>
        {isPending ? (
          <Loader2
            className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-[var(--muted-foreground)]"
            aria-hidden="true"
          />
        ) : (
          <ChevronsUpDown
            className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted-foreground)]"
            aria-hidden="true"
          />
        )}
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground)]">
        <span className="truncate font-mono" data-testid="active-organization-slug">
          {isPending ? "Switching..." : `/${displayedOrganization.slug}`}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          <Link
            href={`/organizations/${displayedOrganization.slug}`}
            onClick={onNavigate}
            className="font-medium text-[var(--foreground)] hover:underline"
          >
            Workspace
          </Link>
          <Link
            href={`/organizations/${displayedOrganization.slug}/members`}
            onClick={onNavigate}
            className="font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            Members
          </Link>
        </div>
      </div>

      {errorMessage && (
        <FormAlert variant="error" message={errorMessage} className="px-2.5 py-2 text-xs" />
      )}
    </section>
  );
}

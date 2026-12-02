import type { OrganizationRole } from "./roles";

export interface OrganizationSummaryItem {
  id: string;
  name: string;
  slug: string;
  role: OrganizationRole;
  createdAt: string;
  updatedAt: string;
}

export type ActiveOrganizationResolution =
  | {
      status: "none";
      activeOrganization: null;
      organizations: OrganizationSummaryItem[];
      shouldPersistPreference: boolean;
      nextPreferredOrganizationId: null;
    }
  | {
      status: "resolved";
      activeOrganization: OrganizationSummaryItem;
      organizations: OrganizationSummaryItem[];
      shouldPersistPreference: boolean;
      nextPreferredOrganizationId: string;
      resolutionReason: "preferred" | "fallback_missing" | "fallback_stale";
    };

/**
 * Pure deterministic resolver for a user's active organization context.
 * Never treats preference alone as authorization: `organizations` must already
 * represent verified memberships from RLS-enforced PostgreSQL queries.
 */
export function resolveActiveOrganizationState(input: {
  preferredOrganizationId: string | null;
  organizations: OrganizationSummaryItem[];
}): ActiveOrganizationResolution {
  const { preferredOrganizationId, organizations } = input;

  if (organizations.length === 0) {
    return {
      status: "none",
      activeOrganization: null,
      organizations: [],
      shouldPersistPreference: preferredOrganizationId !== null,
      nextPreferredOrganizationId: null,
    };
  }

  if (preferredOrganizationId !== null) {
    const matched = organizations.find((org) => org.id === preferredOrganizationId);
    if (matched) {
      return {
        status: "resolved",
        activeOrganization: matched,
        organizations,
        shouldPersistPreference: false,
        nextPreferredOrganizationId: matched.id,
        resolutionReason: "preferred",
      };
    }
  }

  const fallback = organizations[0]!;
  return {
    status: "resolved",
    activeOrganization: fallback,
    organizations,
    shouldPersistPreference: true,
    nextPreferredOrganizationId: fallback.id,
    resolutionReason: preferredOrganizationId === null ? "fallback_missing" : "fallback_stale",
  };
}

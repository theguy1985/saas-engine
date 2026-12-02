import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import type { Database } from "@/types/database.types";
import { getCurrentUser, requireAuthenticatedUser, type AuthenticatedUser } from "../auth/server";
import { createSupabaseServerClient } from "../supabase/server";
import {
  resolveActiveOrganizationState,
  type OrganizationSummaryItem,
} from "./active-organization";
import {
  computeEffectiveInvitationStatus,
  type InvitationStatus,
  type OrganizationRole,
} from "./roles";
import { invitationTokenSchema } from "./schemas";
import { hashInvitationToken } from "./tokens";

export type UserOrganizationSummary = OrganizationSummaryItem;

export type ActiveOrganizationContext =
  | {
      authenticated: false;
      user: null;
      status: "unauthenticated";
      activeOrganization: null;
      organizations: [];
    }
  | {
      authenticated: true;
      user: AuthenticatedUser;
      status: "none";
      activeOrganization: null;
      organizations: [];
    }
  | {
      authenticated: true;
      user: AuthenticatedUser;
      status: "resolved";
      activeOrganization: UserOrganizationSummary;
      organizations: UserOrganizationSummary[];
    };

export interface OrganizationMemberSummary {
  userId: string;
  displayName: string | null;
  avatarUrl: string | null;
  role: OrganizationRole;
  joinedAt: string;
}

export interface OrganizationInvitationSummary {
  id: string;
  organizationId: string;
  email: string;
  role: OrganizationRole;
  status: InvitationStatus;
  effectiveStatus: InvitationStatus;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface InvitationPreviewResult {
  validFormat: boolean;
  found: boolean;
  emailMatches: boolean;
  invitationId: string | null;
  organizationId: string | null;
  organizationName: string | null;
  organizationSlug: string | null;
  role: OrganizationRole | null;
  effectiveStatus: InvitationStatus | null;
  expiresAt: string | null;
}

async function fetchOrganizationsForUser(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<UserOrganizationSummary[]> {
  const { data, error } = await supabase
    .from("organizations")
    .select("id, name, slug, created_at, updated_at, organization_memberships!inner(role, user_id)")
    .eq("organization_memberships.user_id", userId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });

  if (error || !data) {
    return [];
  }

  const organizations: UserOrganizationSummary[] = [];
  for (const row of data) {
    const membership = row.organization_memberships[0];
    if (!membership) {
      continue;
    }
    organizations.push({
      id: row.id,
      name: row.name,
      slug: row.slug,
      role: membership.role,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  return organizations;
}

/**
 * Lists all organizations the currently authenticated user belongs to, along with their role.
 */
export async function listUserOrganizations(): Promise<{
  user: AuthenticatedUser;
  organizations: UserOrganizationSummary[];
}> {
  const user = await requireAuthenticatedUser("/organizations");
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { user, organizations: [] };
  }

  const organizations = await fetchOrganizationsForUser(supabase, user.id);
  return { user, organizations };
}

/**
 * Resolves the active organization context for an authenticated user without relying
 * on browser state or JWT metadata. Falls back cleanly and persists valid fallback
 * preferences when the stored preference is missing or stale.
 */
export async function resolveActiveOrganizationForClient(
  supabase: SupabaseClient<Database>,
  user: AuthenticatedUser,
): Promise<ActiveOrganizationContext> {
  const [profileRes, organizations] = await Promise.all([
    supabase.from("profiles").select("active_organization_id").eq("id", user.id).maybeSingle(),
    fetchOrganizationsForUser(supabase, user.id),
  ]);

  const preferredOrganizationId = profileRes.data?.active_organization_id ?? null;
  const resolution = resolveActiveOrganizationState({
    preferredOrganizationId,
    organizations,
  });

  if (resolution.shouldPersistPreference && !profileRes.error && profileRes.data) {
    await supabase
      .from("profiles")
      .update({ active_organization_id: resolution.nextPreferredOrganizationId })
      .eq("id", user.id);
  }

  if (resolution.status === "none") {
    return {
      authenticated: true,
      user,
      status: "none",
      activeOrganization: null,
      organizations: [],
    };
  }

  return {
    authenticated: true,
    user,
    status: "resolved",
    activeOrganization: resolution.activeOrganization,
    organizations: resolution.organizations,
  };
}

/**
 * Per-request memoized resolver for Server Components and layouts.
 */
export const getActiveOrganizationContext = cache(async (): Promise<ActiveOrganizationContext> => {
  const user = await getCurrentUser();
  if (!user) {
    return {
      authenticated: false,
      user: null,
      status: "unauthenticated",
      activeOrganization: null,
      organizations: [],
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      authenticated: true,
      user,
      status: "none",
      activeOrganization: null,
      organizations: [],
    };
  }

  return resolveActiveOrganizationForClient(supabase, user);
});

/**
 * Loads a single organization by slug strictly for authenticated members.
 * Returns null if the organization does not exist or the user is not a member.
 */
export async function getOrganizationBySlug(
  slug: string,
  returnTo?: string,
): Promise<{
  user: AuthenticatedUser;
  organization: UserOrganizationSummary | null;
}> {
  const user = await requireAuthenticatedUser(returnTo ?? `/organizations/${slug}`);
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { user, organization: null };
  }

  const { data, error } = await supabase
    .from("organizations")
    .select("id, name, slug, created_at, updated_at, organization_memberships!inner(role, user_id)")
    .eq("slug", slug)
    .eq("organization_memberships.user_id", user.id)
    .maybeSingle();

  if (error || !data) {
    return { user, organization: null };
  }

  const membership = data.organization_memberships[0];
  if (!membership) {
    return { user, organization: null };
  }

  return {
    user,
    organization: {
      id: data.id,
      name: data.name,
      slug: data.slug,
      role: membership.role,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    },
  };
}

/**
 * Loads organization members through the narrowly scoped `get_organization_members` RPC.
 */
export async function getOrganizationMembers(
  organizationId: string,
): Promise<OrganizationMemberSummary[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return [];
  }

  const { data, error } = await supabase.rpc("get_organization_members", {
    target_organization_id: organizationId,
  });

  if (error || !data) {
    return [];
  }

  return data.map((row) => ({
    userId: row.user_id,
    displayName: row.display_name ?? null,
    avatarUrl: row.avatar_url ?? null,
    role: row.role,
    joinedAt: row.joined_at,
  }));
}

/**
 * Lists invitations for an organization (accessible only to owners and admins via RLS).
 * Never selects `token_hash`.
 */
export async function listOrganizationInvitations(
  organizationId: string,
): Promise<OrganizationInvitationSummary[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return [];
  }

  const { data, error } = await supabase
    .from("organization_invitations")
    .select(
      "id, organization_id, email, role, status, expires_at, accepted_at, revoked_at, created_at",
    )
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false });

  if (error || !data) {
    return [];
  }

  return data.map((row) => ({
    id: row.id,
    organizationId: row.organization_id,
    email: row.email,
    role: row.role,
    status: row.status,
    effectiveStatus: computeEffectiveInvitationStatus(row.status, row.expires_at),
    expiresAt: row.expires_at,
    acceptedAt: row.accepted_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  }));
}

/**
 * Resolves a safe preview for an invitation token for the currently authenticated user.
 */
export async function getInvitationPreview(rawToken: string): Promise<InvitationPreviewResult> {
  const parsed = invitationTokenSchema.safeParse(rawToken);
  if (!parsed.success) {
    return {
      validFormat: false,
      found: false,
      emailMatches: false,
      invitationId: null,
      organizationId: null,
      organizationName: null,
      organizationSlug: null,
      role: null,
      effectiveStatus: null,
      expiresAt: null,
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      validFormat: true,
      found: false,
      emailMatches: false,
      invitationId: null,
      organizationId: null,
      organizationName: null,
      organizationSlug: null,
      role: null,
      effectiveStatus: null,
      expiresAt: null,
    };
  }

  const tokenHash = hashInvitationToken(parsed.data);
  const { data, error } = await supabase.rpc("get_organization_invitation_preview", {
    token_hash_input: tokenHash,
  });

  if (error || !data || data.length === 0) {
    return {
      validFormat: true,
      found: false,
      emailMatches: false,
      invitationId: null,
      organizationId: null,
      organizationName: null,
      organizationSlug: null,
      role: null,
      effectiveStatus: null,
      expiresAt: null,
    };
  }

  const row = data[0];
  if (!row) {
    return {
      validFormat: true,
      found: false,
      emailMatches: false,
      invitationId: null,
      organizationId: null,
      organizationName: null,
      organizationSlug: null,
      role: null,
      effectiveStatus: null,
      expiresAt: null,
    };
  }

  return {
    validFormat: true,
    found: true,
    emailMatches: row.email_matches,
    invitationId: row.invitation_id ?? null,
    organizationId: row.organization_id ?? null,
    organizationName: row.organization_name ?? null,
    organizationSlug: row.organization_slug ?? null,
    role: row.role ?? null,
    effectiveStatus: row.effective_status ?? null,
    expiresAt: row.expires_at ?? null,
  };
}

import "server-only";

import type { PlatformOrganizationRole } from "../platform/contracts";
import {
  createPlatformSupabaseClient,
  getPlatformActiveOrganizationContext,
  requirePlatformUser,
  type PlatformOrganizationSummary,
  type PlatformUser,
} from "../platform/contracts.server";
import type { ProjectStatus, ProjectStatusFilter } from "./roles";
import { projectSlugSchema } from "./schemas";

export interface ProjectSummary {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  description: string | null;
  status: ProjectStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type ActiveOrganizationProjectsResult =
  | {
      status: "no_organization";
      user: PlatformUser;
      activeOrganization: null;
      projects: [];
    }
  | {
      status: "resolved";
      user: PlatformUser;
      activeOrganization: PlatformOrganizationSummary;
      projects: ProjectSummary[];
    };

export type ActiveOrganizationProjectDetailResult =
  | {
      status: "no_organization";
      user: PlatformUser;
      activeOrganization: null;
      project: null;
      role: null;
    }
  | {
      status: "not_found";
      user: PlatformUser;
      activeOrganization: PlatformOrganizationSummary;
      project: null;
      role: null;
    }
  | {
      status: "resolved";
      user: PlatformUser;
      activeOrganization: PlatformOrganizationSummary;
      project: ProjectSummary;
      role: PlatformOrganizationRole;
    };

interface ProjectRow {
  id: string;
  organization_id: string;
  name: string;
  slug: string;
  description: string | null;
  status: ProjectStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
}

function mapProjectRow(row: ProjectRow): ProjectSummary {
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    status: row.status,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Lists projects scoped strictly to the user's resolved active organization.
 */
export async function listActiveOrganizationProjects(
  statusFilter: ProjectStatusFilter = "all",
): Promise<ActiveOrganizationProjectsResult> {
  const user = await requirePlatformUser("/projects");
  const orgContext = await getPlatformActiveOrganizationContext();
  if (orgContext.status !== "resolved") {
    return {
      status: "no_organization",
      user,
      activeOrganization: null,
      projects: [],
    };
  }

  const supabase = await createPlatformSupabaseClient();
  if (!supabase) {
    return {
      status: "resolved",
      user,
      activeOrganization: orgContext.activeOrganization,
      projects: [],
    };
  }

  let query = supabase
    .from("projects")
    .select(
      "id, organization_id, name, slug, description, status, created_by, created_at, updated_at",
    )
    .eq("organization_id", orgContext.activeOrganization.id);

  if (statusFilter !== "all") {
    query = query.eq("status", statusFilter);
  }

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  if (error || !data) {
    return {
      status: "resolved",
      user,
      activeOrganization: orgContext.activeOrganization,
      projects: [],
    };
  }

  return {
    status: "resolved",
    user,
    activeOrganization: orgContext.activeOrganization,
    projects: data.map(mapProjectRow),
  };
}

/**
 * Resolves a project by slug within the caller's active organization and independently
 * verifies current database membership on that project's organization_id.
 */
export async function getActiveOrganizationProjectBySlug(
  slug: string,
  returnTo?: string,
): Promise<ActiveOrganizationProjectDetailResult> {
  const user = await requirePlatformUser(returnTo ?? `/projects/${slug}`);
  const orgContext = await getPlatformActiveOrganizationContext();
  if (orgContext.status !== "resolved") {
    return {
      status: "no_organization",
      user,
      activeOrganization: null,
      project: null,
      role: null,
    };
  }

  const parsedSlug = projectSlugSchema.safeParse(slug);
  if (!parsedSlug.success) {
    return {
      status: "not_found",
      user,
      activeOrganization: orgContext.activeOrganization,
      project: null,
      role: null,
    };
  }

  const supabase = await createPlatformSupabaseClient();
  if (!supabase) {
    return {
      status: "not_found",
      user,
      activeOrganization: orgContext.activeOrganization,
      project: null,
      role: null,
    };
  }

  const { data: projectData, error: projectError } = await supabase
    .from("projects")
    .select(
      "id, organization_id, name, slug, description, status, created_by, created_at, updated_at",
    )
    .eq("organization_id", orgContext.activeOrganization.id)
    .eq("slug", parsedSlug.data)
    .maybeSingle();

  if (projectError || !projectData) {
    return {
      status: "not_found",
      user,
      activeOrganization: orgContext.activeOrganization,
      project: null,
      role: null,
    };
  }

  const { data: membershipData, error: membershipError } = await supabase
    .from("organization_memberships")
    .select("role")
    .eq("organization_id", projectData.organization_id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (membershipError || !membershipData) {
    return {
      status: "not_found",
      user,
      activeOrganization: orgContext.activeOrganization,
      project: null,
      role: null,
    };
  }

  return {
    status: "resolved",
    user,
    activeOrganization: orgContext.activeOrganization,
    project: mapProjectRow(projectData),
    role: membershipData.role,
  };
}

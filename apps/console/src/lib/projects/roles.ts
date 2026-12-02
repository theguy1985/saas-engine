import type { Database } from "@/types/database.types";
import type { OrganizationRole } from "../organizations/roles";

export type ProjectStatus = Database["public"]["Enums"]["project_status"];
export type ProjectStatusFilter = "all" | ProjectStatus;

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  active: "Active",
  archived: "Archived",
};

export function parseProjectStatusFilter(raw: string | undefined): ProjectStatusFilter {
  if (raw === "active" || raw === "archived" || raw === "all") {
    return raw;
  }
  return "all";
}

export function canViewProjects(role: OrganizationRole | null): boolean {
  return role !== null;
}

export function canCreateProject(role: OrganizationRole | null): boolean {
  return role !== null;
}

export function canUpdateProjectMetadata(role: OrganizationRole | null): boolean {
  return role !== null;
}

export function canArchiveProject(role: OrganizationRole | null): boolean {
  return role === "owner" || role === "admin";
}

export function canRestoreProject(role: OrganizationRole | null): boolean {
  return role === "owner" || role === "admin";
}

export function canTransitionProjectStatus(
  role: OrganizationRole | null,
  currentStatus: ProjectStatus,
  nextStatus: ProjectStatus,
): boolean {
  if (currentStatus === nextStatus) {
    return false;
  }
  if (nextStatus === "archived") {
    return canArchiveProject(role);
  }
  return canRestoreProject(role);
}

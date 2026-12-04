import type { Database } from "@/types/database.types";
import type { PlatformOrganizationRole } from "../platform/contracts";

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

export function canViewProjects(role: PlatformOrganizationRole | null): boolean {
  return role !== null;
}

export function canCreateProject(role: PlatformOrganizationRole | null): boolean {
  return role !== null;
}

export function canUpdateProjectMetadata(role: PlatformOrganizationRole | null): boolean {
  return role !== null;
}

export function canArchiveProject(role: PlatformOrganizationRole | null): boolean {
  return role === "owner" || role === "admin";
}

export function canRestoreProject(role: PlatformOrganizationRole | null): boolean {
  return role === "owner" || role === "admin";
}

export function canTransitionProjectStatus(
  role: PlatformOrganizationRole | null,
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

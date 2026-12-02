import type { Database } from "@/types/database.types";

export type OrganizationRole = Database["public"]["Enums"]["organization_role"];
export type InvitationStatus = Database["public"]["Enums"]["invitation_status"];
export type InvitableRole = Extract<OrganizationRole, "admin" | "member">;

export const ROLE_LABELS: Record<OrganizationRole, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
};

export function canUpdateOrganization(role: OrganizationRole): boolean {
  return role === "owner" || role === "admin";
}

export function canDeleteOrganization(role: OrganizationRole): boolean {
  return role === "owner";
}

export function canInviteMembers(role: OrganizationRole): boolean {
  return role === "owner" || role === "admin";
}

export function getAllowedInviteRoles(role: OrganizationRole): InvitableRole[] {
  if (role === "owner") {
    return ["member", "admin"];
  }
  if (role === "admin") {
    return ["member"];
  }
  return [];
}

export function canManageMemberRoles(role: OrganizationRole): boolean {
  return role === "owner";
}

export function canRemoveMember(
  actorRole: OrganizationRole,
  targetRole: OrganizationRole,
  isSelf: boolean,
): boolean {
  if (isSelf) {
    return true;
  }
  if (actorRole === "owner") {
    return true;
  }
  if (actorRole === "admin") {
    return targetRole === "member";
  }
  return false;
}

export function canRevokeInvitation(
  actorRole: OrganizationRole,
  invitationRole: OrganizationRole,
): boolean {
  if (actorRole === "owner") {
    return true;
  }
  if (actorRole === "admin") {
    return invitationRole === "member";
  }
  return false;
}

export function computeEffectiveInvitationStatus(
  status: InvitationStatus,
  expiresAt: string | Date,
  now: Date = new Date(),
): InvitationStatus {
  if (status === "pending") {
    const expiryDate = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
    if (Number.isNaN(expiryDate.getTime()) || expiryDate.getTime() <= now.getTime()) {
      return "expired";
    }
  }
  return status;
}

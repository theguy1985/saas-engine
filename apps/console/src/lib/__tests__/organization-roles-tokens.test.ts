import { describe, expect, it } from "vitest";
import { mapOrganizationError } from "../organizations/errors";
import {
  canDeleteOrganization,
  canInviteMembers,
  canManageMemberRoles,
  canRemoveMember,
  canRevokeInvitation,
  canUpdateOrganization,
  computeEffectiveInvitationStatus,
  getAllowedInviteRoles,
} from "../organizations/roles";
import { generateInvitationToken, hashInvitationToken } from "../organizations/tokens";

describe("Organization role helpers, invitation tokens, expiry, and error mapping", () => {
  it("generates 256-bit random tokens and deterministic SHA-256 hex hashes", () => {
    const first = generateInvitationToken();
    const second = generateInvitationToken();

    expect(first.rawToken.length).toBeGreaterThanOrEqual(40);
    expect(first.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(first.tokenHash).not.toBe(first.rawToken);
    expect(hashInvitationToken(first.rawToken)).toBe(first.tokenHash);
    expect(first.rawToken).not.toBe(second.rawToken);
    expect(first.tokenHash).not.toBe(second.tokenHash);
  });

  it("computes effective invitation expiry status accurately", () => {
    const now = new Date("2026-12-02T12:00:00.000Z");

    expect(computeEffectiveInvitationStatus("pending", "2026-12-03T12:00:00.000Z", now)).toBe(
      "pending",
    );
    expect(computeEffectiveInvitationStatus("pending", "2026-12-02T12:00:00.000Z", now)).toBe(
      "expired",
    );
    expect(computeEffectiveInvitationStatus("pending", "2026-12-01T12:00:00.000Z", now)).toBe(
      "expired",
    );
    expect(computeEffectiveInvitationStatus("accepted", "2026-12-01T12:00:00.000Z", now)).toBe(
      "accepted",
    );
    expect(computeEffectiveInvitationStatus("revoked", "2026-12-01T12:00:00.000Z", now)).toBe(
      "revoked",
    );
  });

  it("enforces owner, admin, and member authority rules in role helpers", () => {
    expect(canUpdateOrganization("owner")).toBe(true);
    expect(canUpdateOrganization("admin")).toBe(true);
    expect(canUpdateOrganization("member")).toBe(false);

    expect(canDeleteOrganization("owner")).toBe(true);
    expect(canDeleteOrganization("admin")).toBe(false);
    expect(canDeleteOrganization("member")).toBe(false);

    expect(canInviteMembers("owner")).toBe(true);
    expect(canInviteMembers("admin")).toBe(true);
    expect(canInviteMembers("member")).toBe(false);

    expect(getAllowedInviteRoles("owner")).toEqual(["member", "admin"]);
    expect(getAllowedInviteRoles("admin")).toEqual(["member"]);
    expect(getAllowedInviteRoles("member")).toEqual([]);

    expect(canManageMemberRoles("owner")).toBe(true);
    expect(canManageMemberRoles("admin")).toBe(false);
    expect(canManageMemberRoles("member")).toBe(false);

    expect(canRemoveMember("owner", "admin", false)).toBe(true);
    expect(canRemoveMember("admin", "member", false)).toBe(true);
    expect(canRemoveMember("admin", "admin", false)).toBe(false);
    expect(canRemoveMember("admin", "owner", false)).toBe(false);
    expect(canRemoveMember("member", "member", false)).toBe(false);
    expect(canRemoveMember("member", "member", true)).toBe(true);

    expect(canRevokeInvitation("owner", "admin")).toBe(true);
    expect(canRevokeInvitation("admin", "member")).toBe(true);
    expect(canRevokeInvitation("admin", "admin")).toBe(false);
    expect(canRevokeInvitation("member", "member")).toBe(false);
  });

  it("maps PostgreSQL errors to safe user-facing messages", () => {
    expect(mapOrganizationError({ code: "23505", message: "organizations_slug_unique" })).toContain(
      "slug already exists",
    );
    expect(
      mapOrganizationError({
        code: "23505",
        message: "organization_invitations_active_unique_idx",
      }),
    ).toContain("pending invitation");
    expect(
      mapOrganizationError({ code: "P0001", message: "Cannot remove the last owner" }),
    ).toContain("at least one owner");
    expect(mapOrganizationError({ code: "P0001", message: "Invitation has expired" })).toContain(
      "expired",
    );
    expect(
      mapOrganizationError({ code: "P0001", message: "Invitation has been revoked" }),
    ).toContain("revoked");
    expect(
      mapOrganizationError({
        code: "42501",
        message: "Authenticated email does not match this invitation",
      }),
    ).toContain("does not match");
    expect(mapOrganizationError({ code: "42501", message: "permission denied" })).toContain(
      "permission",
    );
  });
});

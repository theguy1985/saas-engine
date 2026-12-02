import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  resolveActiveOrganizationState,
  type OrganizationSummaryItem,
} from "../organizations/active-organization";
import { mapOrganizationError } from "../organizations/errors";
import { selectActiveOrganizationSchema } from "../organizations/schemas";

const ORG_A: OrganizationSummaryItem = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Acme Alpha",
  slug: "acme-alpha",
  role: "owner",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const ORG_B: OrganizationSummaryItem = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Beta Labs",
  slug: "beta-labs",
  role: "member",
  createdAt: "2026-12-01T01:00:00.000Z",
  updatedAt: "2026-12-01T01:00:00.000Z",
};

const NON_MEMBER_ORG_ID = "33333333-3333-4333-8333-333333333333";

describe("Active organization resolution", () => {
  it("returns no-organization state when user has no memberships and preference is null", () => {
    const result = resolveActiveOrganizationState({
      preferredOrganizationId: null,
      organizations: [],
    });

    expect(result).toEqual({
      status: "none",
      activeOrganization: null,
      organizations: [],
      shouldPersistPreference: false,
      nextPreferredOrganizationId: null,
    });
  });

  it("clears stale stored preference when user has no remaining memberships", () => {
    const result = resolveActiveOrganizationState({
      preferredOrganizationId: NON_MEMBER_ORG_ID,
      organizations: [],
    });

    expect(result).toEqual({
      status: "none",
      activeOrganization: null,
      organizations: [],
      shouldPersistPreference: true,
      nextPreferredOrganizationId: null,
    });
  });

  it("resolves preferred organization without rewriting DB when user belongs to it", () => {
    const result = resolveActiveOrganizationState({
      preferredOrganizationId: ORG_B.id,
      organizations: [ORG_A, ORG_B],
    });

    expect(result).toEqual({
      status: "resolved",
      activeOrganization: ORG_B,
      organizations: [ORG_A, ORG_B],
      shouldPersistPreference: false,
      nextPreferredOrganizationId: ORG_B.id,
      resolutionReason: "preferred",
    });
  });

  it("falls back cleanly and requests persistence when stored preference is missing", () => {
    const result = resolveActiveOrganizationState({
      preferredOrganizationId: null,
      organizations: [ORG_A, ORG_B],
    });

    expect(result).toEqual({
      status: "resolved",
      activeOrganization: ORG_A,
      organizations: [ORG_A, ORG_B],
      shouldPersistPreference: true,
      nextPreferredOrganizationId: ORG_A.id,
      resolutionReason: "fallback_missing",
    });
  });

  it("falls back cleanly when stored preference is stale or membership was revoked", () => {
    const result = resolveActiveOrganizationState({
      preferredOrganizationId: NON_MEMBER_ORG_ID,
      organizations: [ORG_B],
    });

    expect(result).toEqual({
      status: "resolved",
      activeOrganization: ORG_B,
      organizations: [ORG_B],
      shouldPersistPreference: true,
      nextPreferredOrganizationId: ORG_B.id,
      resolutionReason: "fallback_stale",
    });
  });
});

describe("Active organization Zod validation & error mapping", () => {
  it("validates UUIDs for organization selection", () => {
    expect(selectActiveOrganizationSchema.safeParse({ organizationId: ORG_A.id }).success).toBe(
      true,
    );
    expect(selectActiveOrganizationSchema.safeParse({ organizationId: "" }).success).toBe(false);
    expect(selectActiveOrganizationSchema.safeParse({ organizationId: "not-a-uuid" }).success).toBe(
      false,
    );
  });

  it("maps PostgreSQL active-organization trigger errors without leaking SQL internals", () => {
    expect(
      mapOrganizationError(
        {
          code: "42501",
          message: "Active organization must reference an organization you belong to.",
        },
        "Fallback",
      ),
    ).toBe("You do not belong to the selected organization.");

    expect(
      mapOrganizationError(
        {
          code: "42501",
          message: "invalid active organization update rejected",
        },
        "Fallback",
      ),
    ).toBe("You do not belong to the selected organization.");

    expect(
      mapOrganizationError(
        {
          code: "42501",
          message: "permission denied for table profiles",
        },
        "Fallback",
      ),
    ).toBe("You do not have permission to perform this action.");
  });

  it("keeps browser client components free of server-only organization imports", () => {
    const switcherPath = path.resolve(
      import.meta.dirname,
      "../../components/organizations/organization-switcher.tsx",
    );
    const content = fs.readFileSync(switcherPath, "utf8");
    expect(content).not.toContain("organizations/server");
    expect(content).not.toContain("auth/server");
  });
});

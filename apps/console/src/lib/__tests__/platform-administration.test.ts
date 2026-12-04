import { afterEach, describe, expect, it } from "vitest";
import { EnvValidationError } from "../env";
import { parsePlatformAdminEnv } from "../env.server";
import {
  auditMetadataSchema,
  canAccessPlatformAdmin,
  canManageOrganizationAccess,
  canManagePlatformAdmins,
  canManagePlatformCatalog,
  canTransitionCatalogProductStatus,
  canTransitionOrganizationAccessStatus,
  evaluateBootstrapEligibility,
  grantPlatformAdminSchema,
  managePlatformAdminSchema,
  mapPlatformAdminError,
  savePlatformProductSchema,
  setOrganizationProductAccessSchema,
} from "../platform/admin-permissions";

describe("Platform administration allowlist environment configuration", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it("handles empty or unset allowlist cleanly without error", () => {
    expect(parsePlatformAdminEnv({})).toEqual({
      emailAllowlist: [],
      hasAllowlist: false,
    });
    expect(parsePlatformAdminEnv({ PLATFORM_ADMIN_EMAIL_ALLOWLIST: "   " })).toEqual({
      emailAllowlist: [],
      hasAllowlist: false,
    });
    expect(parsePlatformAdminEnv({ PLATFORM_ADMIN_EMAIL_ALLOWLIST: " , , " })).toEqual({
      emailAllowlist: [],
      hasAllowlist: false,
    });
  });

  it("normalizes case, trims whitespace, and deduplicates valid allowlist emails", () => {
    expect(
      parsePlatformAdminEnv({
        PLATFORM_ADMIN_EMAIL_ALLOWLIST:
          " Alice.Ops@Example.COM, bob@example.com , alice.ops@example.com ",
      }),
    ).toEqual({
      emailAllowlist: ["alice.ops@example.com", "bob@example.com"],
      hasAllowlist: true,
    });
  });

  it("rejects invalid email entries without echoing allowlist contents in errors", () => {
    let caught: unknown = null;
    try {
      parsePlatformAdminEnv({
        PLATFORM_ADMIN_EMAIL_ALLOWLIST: "valid@example.com, not-an-email-secret-value",
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(EnvValidationError);
    const err = caught as EnvValidationError;
    expect(err.message).not.toContain("valid@example.com");
    expect(err.message).not.toContain("not-an-email-secret-value");
  });

  it("blocks access from browser contexts", () => {
    (globalThis as { window?: unknown }).window = {};
    expect(() =>
      parsePlatformAdminEnv({
        PLATFORM_ADMIN_EMAIL_ALLOWLIST: "ops@example.com",
      }),
    ).toThrowError(/browser/i);
  });
});

describe("Bootstrap eligibility & role permission matrix", () => {
  it("enforces authenticated + verified + allowlisted + non-revoked checks for bootstrap", () => {
    expect(
      evaluateBootstrapEligibility({
        authenticated: false,
        email: "ops@example.com",
        emailConfirmedAt: "2026-12-01T00:00:00Z",
        allowlist: ["ops@example.com"],
        existingAdminStatus: null,
      }),
    ).toEqual({ eligible: false, reason: "unauthenticated" });

    expect(
      evaluateBootstrapEligibility({
        authenticated: true,
        email: "ops@example.com",
        emailConfirmedAt: null,
        allowlist: ["ops@example.com"],
        existingAdminStatus: null,
      }),
    ).toEqual({ eligible: false, reason: "email_unverified" });

    expect(
      evaluateBootstrapEligibility({
        authenticated: true,
        email: "user@example.com",
        emailConfirmedAt: "2026-12-01T00:00:00Z",
        allowlist: ["ops@example.com"],
        existingAdminStatus: null,
      }),
    ).toEqual({ eligible: false, reason: "not_in_allowlist" });

    expect(
      evaluateBootstrapEligibility({
        authenticated: true,
        email: "ops@example.com",
        emailConfirmedAt: "2026-12-01T00:00:00Z",
        allowlist: [],
        existingAdminStatus: null,
      }),
    ).toEqual({ eligible: false, reason: "not_in_allowlist" });

    expect(
      evaluateBootstrapEligibility({
        authenticated: true,
        email: "ops@example.com",
        emailConfirmedAt: "2026-12-01T00:00:00Z",
        allowlist: ["ops@example.com"],
        existingAdminStatus: "revoked",
      }),
    ).toEqual({ eligible: false, reason: "revoked_record_exists" });

    expect(
      evaluateBootstrapEligibility({
        authenticated: true,
        email: "OPS@Example.com",
        emailConfirmedAt: "2026-12-01T00:00:00Z",
        allowlist: ["ops@example.com"],
        existingAdminStatus: "active",
      }),
    ).toEqual({ eligible: true, reason: "already_active" });

    expect(
      evaluateBootstrapEligibility({
        authenticated: true,
        email: " Ops@Example.COM ",
        emailConfirmedAt: "2026-12-01T00:00:00Z",
        allowlist: ["ops@example.com"],
        existingAdminStatus: null,
      }),
    ).toEqual({ eligible: true, reason: "eligible_for_bootstrap" });
  });

  it("enforces role permissions cleanly across super_admin, operator, and null", () => {
    expect(canAccessPlatformAdmin("super_admin")).toBe(true);
    expect(canAccessPlatformAdmin("operator")).toBe(true);
    expect(canAccessPlatformAdmin(null)).toBe(false);

    expect(canManagePlatformCatalog("super_admin")).toBe(true);
    expect(canManagePlatformCatalog("operator")).toBe(false);
    expect(canManagePlatformCatalog(null)).toBe(false);

    expect(canManageOrganizationAccess("super_admin")).toBe(true);
    expect(canManageOrganizationAccess("operator")).toBe(true);
    expect(canManageOrganizationAccess(null)).toBe(false);

    expect(canManagePlatformAdmins("super_admin")).toBe(true);
    expect(canManagePlatformAdmins("operator")).toBe(false);
    expect(canManagePlatformAdmins(null)).toBe(false);
  });

  it("validates catalog and tenant product-access lifecycle transitions", () => {
    expect(canTransitionCatalogProductStatus(null, "draft")).toBe(true);
    expect(canTransitionCatalogProductStatus(null, "published")).toBe(true);
    expect(canTransitionCatalogProductStatus(null, "retired")).toBe(false);

    expect(canTransitionCatalogProductStatus("draft", "published")).toBe(true);
    expect(canTransitionCatalogProductStatus("draft", "retired")).toBe(true);
    expect(canTransitionCatalogProductStatus("published", "retired")).toBe(true);
    expect(canTransitionCatalogProductStatus("published", "draft")).toBe(false);
    expect(canTransitionCatalogProductStatus("retired", "published")).toBe(false);

    expect(canTransitionOrganizationAccessStatus(null, "enabled")).toBe(true);
    expect(canTransitionOrganizationAccessStatus(null, "suspended")).toBe(false);
    expect(canTransitionOrganizationAccessStatus("enabled", "suspended")).toBe(true);
    expect(canTransitionOrganizationAccessStatus("enabled", "revoked")).toBe(true);
    expect(canTransitionOrganizationAccessStatus("enabled", "enabled")).toBe(false);
    expect(canTransitionOrganizationAccessStatus("suspended", "enabled")).toBe(true);
    expect(canTransitionOrganizationAccessStatus("suspended", "revoked")).toBe(true);
    expect(canTransitionOrganizationAccessStatus("revoked", "enabled")).toBe(true);
    expect(canTransitionOrganizationAccessStatus("revoked", "suspended")).toBe(false);
  });

  it("validates bounded secret-free audit metadata and admin action inputs", () => {
    expect(
      auditMetadataSchema.safeParse({
        module_id: "commercial-fixture",
        previous_status: null,
        next_status: "published",
        confirmed: true,
      }).success,
    ).toBe(true);

    expect(
      auditMetadataSchema.safeParse({
        allowlist: "ops@example.com",
      }).success,
    ).toBe(false);

    expect(
      auditMetadataSchema.safeParse({
        password: "secret",
      }).success,
    ).toBe(false);

    expect(
      savePlatformProductSchema.safeParse({
        moduleId: "commercial-fixture",
        name: "Commercial Fixture",
        description: "Test product",
        targetStatus: "published",
      }).success,
    ).toBe(true);

    expect(
      setOrganizationProductAccessSchema.safeParse({
        organizationId: "11111111-1111-4111-8111-111111111111",
        productId: "22222222-2222-4222-8222-222222222222",
        targetStatus: "suspended",
      }).success,
    ).toBe(true);

    expect(
      grantPlatformAdminSchema.safeParse({
        email: "Operator@Example.COM",
        role: "operator",
      }),
    ).toMatchObject({
      success: true,
      data: { email: "operator@example.com", role: "operator" },
    });

    expect(
      managePlatformAdminSchema.safeParse({
        adminId: "11111111-1111-4111-8111-111111111111",
        operation: "revoke",
      }).success,
    ).toBe(true);
  });

  it("maps platform admin PostgreSQL errors without leaking SQL internals", () => {
    expect(
      mapPlatformAdminError({
        code: "P0001",
        message: "Platform must retain at least one active super_admin",
      }),
    ).toContain("at least one active super_admin");

    expect(
      mapPlatformAdminError({
        code: "42501",
        message: "permission denied for function admin_save_platform_product",
      }),
    ).toContain("platform administrator permissions");

    expect(
      mapPlatformAdminError({
        code: "P0001",
        message: "Revoked administrator records cannot be reactivated via bootstrap",
      }),
    ).toContain("cannot be reactivated through bootstrap");
  });
});

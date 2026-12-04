import { afterEach, describe, expect, it, vi } from "vitest";
import { EnvValidationError } from "../env";
import { parseServerEnv } from "../env.server";
import { auditMetadataSchema, sanitizeAuditMetadata } from "../platform/admin-permissions";
import {
  buildOperationalHealthSummary,
  buildProductRegistryDiagnostics,
  parseAuditFilterParams,
} from "../platform/operations";
import { getDeploymentModuleRegistry } from "../platform/registry";
import { commercialFixtureModuleManifest } from "@/modules/fixtures/commercial-fixture.manifest";
import { projectsModuleManifest } from "@/modules/projects/manifest";

describe("Platform operational health aggregation & failure handling", () => {
  it("keeps process liveness distinct from readiness when dependencies are unconfigured or unavailable", () => {
    const degraded = buildOperationalHealthSummary({
      checkedAt: "2026-12-04T00:00:00Z",
      livenessOk: true,
      diagnostics: {
        status: "degraded",
        checks: {
          configuration: "ok",
          supabase_auth: "not_configured",
          database: "ok",
        },
        subsystems: [
          {
            id: "console",
            name: "Console Runtime",
            state: "ok",
            category: "ok",
            detail: "Active.",
            latencyMs: 0,
          },
          {
            id: "configuration",
            name: "Environment Validation",
            state: "ok",
            category: "ok",
            detail: "Valid.",
            latencyMs: 0,
          },
          {
            id: "supabase_auth",
            name: "Supabase Auth API",
            state: "not_configured",
            category: "not_configured",
            detail: "Optional Auth URL not set.",
            latencyMs: null,
          },
          {
            id: "database",
            name: "PostgreSQL Database",
            state: "ok",
            category: "ok",
            detail: "SELECT 1 ok.",
            latencyMs: 4,
          },
        ],
      },
      adminEnvValid: true,
      adminAllowlistConfigured: true,
      registryHealthy: true,
      installedModuleCount: 2,
      catalogChecked: true,
      catalogIssueCount: 0,
      recentErrorCount: 0,
    });

    expect(degraded.overallState).toBe("degraded");
    expect(degraded.indicators.find((i) => i.id === "liveness")?.state).toBe("healthy");
    expect(degraded.indicators.find((i) => i.id === "readiness")?.state).toBe("degraded");
    expect(degraded.indicators.find((i) => i.id === "supabase_auth")?.state).toBe("degraded");
    expect(degraded.indicators.find((i) => i.id === "database")?.state).toBe("healthy");
  });

  it("handles readiness probe crashes gracefully while flagging recent denials and invalid admin env", () => {
    const failed = buildOperationalHealthSummary({
      checkedAt: "2026-12-04T00:00:00Z",
      livenessOk: true,
      diagnostics: null,
      diagnosticsError: true,
      adminEnvValid: false,
      adminAllowlistConfigured: false,
      registryHealthy: true,
      installedModuleCount: 1,
      catalogChecked: false,
      catalogIssueCount: 0,
      recentErrorCount: 3,
    });

    expect(failed.overallState).toBe("unavailable");
    expect(failed.indicators.find((i) => i.id === "liveness")?.state).toBe("healthy");
    expect(failed.indicators.find((i) => i.id === "readiness")?.state).toBe("not_checked");
    expect(failed.indicators.find((i) => i.id === "configuration")?.state).toBe("unavailable");
    expect(failed.indicators.find((i) => i.id === "catalog")?.state).toBe("not_checked");
    expect(failed.indicators.find((i) => i.id === "recent_errors")?.state).toBe("degraded");
  });
});

describe("Product registry & catalog diagnostics", () => {
  it("detects missing installed modules, disabled modules, internal leaks, missing catalog entries, retired active access, duplicates, and metadata issues", () => {
    const disabledCommercial = {
      ...commercialFixtureModuleManifest,
      id: "disabled-suite",
      baseRoute: "/disabled-suite",
      status: "disabled" as const,
      navigation: [
        {
          ...commercialFixtureModuleManifest.navigation[0]!,
          id: "disabled-suite.home",
          href: "/disabled-suite",
        },
      ],
    };

    const report = buildProductRegistryDiagnostics({
      registeredModules: [
        projectsModuleManifest,
        commercialFixtureModuleManifest,
        disabledCommercial,
      ],
      catalogProducts: [
        // 1. Internal module leaked into commercial catalog (published!)
        {
          id: "11111111-1111-4111-8111-111111111111",
          moduleId: "projects",
          name: "Projects Leak",
          description: null,
          status: "published",
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
        },
        // 2. Disabled module published cleanly in catalog -> operationally unavailable
        {
          id: "22222222-2222-4222-8222-222222222222",
          moduleId: "disabled-suite",
          name: "Disabled Suite",
          description: null,
          status: "published",
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
        },
        // 3. Retired orphan missing module + lingering active org access + invalid blank name
        {
          id: "33333333-3333-4333-8333-333333333333",
          moduleId: "legacy-addon",
          name: "   ",
          description: null,
          status: "retired",
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
        },
        // 4. Duplicate mapping for commercial module? Add duplicate legacy-addon row!
        {
          id: "44444444-4444-4444-8444-444444444444",
          moduleId: "legacy-addon",
          name: "Legacy Addon",
          description: null,
          status: "published",
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
        },
      ],
      accessSummaries: [
        {
          productId: "33333333-3333-4333-8333-333333333333",
          enabledCount: 2,
          suspendedCount: 1,
          revokedCount: 0,
        },
      ],
    });

    const issueCodes = new Set(report.issues.map((i) => i.code));
    expect(issueCodes.has("internal_module_in_catalog")).toBe(true);
    expect(issueCodes.has("module_disabled")).toBe(true);
    expect(issueCodes.has("commercial_missing_catalog")).toBe(true);
    expect(issueCodes.has("missing_installed_module")).toBe(true);
    expect(issueCodes.has("retired_product_with_active_access")).toBe(true);
    expect(issueCodes.has("duplicate_or_conflicting_mapping")).toBe(true);
    expect(issueCodes.has("invalid_product_metadata")).toBe(true);
    expect(issueCodes.has("published_not_operationally_available")).toBe(true);

    const legacyRow = report.rows.find((r) => r.moduleId === "legacy-addon");
    expect(legacyRow).toMatchObject({
      installed: false,
      enabledOrgCount: 2,
      suspendedOrgCount: 1,
      diagnosticStatus: "error",
    });

    const guidanceIssue = report.issues.find((i) => i.code === "internal_module_in_catalog");
    expect(guidanceIssue?.whatIsWrong).toBeTruthy();
    expect(guidanceIssue?.whyItMatters).toBeTruthy();
    expect(guidanceIssue?.recommendedAction).toBeTruthy();
    expect(guidanceIssue?.resolutionPath).toBe("admin_ui");
  });
});

describe("Audit filter validation & metadata redaction", () => {
  it("validates bounded pagination and rejects malformed filter injections or inverted date ranges", () => {
    const valid = parseAuditFilterParams({
      page: "2",
      pageSize: "10",
      actor: "system",
      action: "org_access.enabled",
      targetType: "organization_product_access",
      targetId: "org-123",
      from: "2026-12-01",
      to: "2026-12-05",
      q: "org_access",
    });
    expect(valid.validationError).toBeNull();
    expect(valid.filters).toMatchObject({
      page: 2,
      pageSize: 10,
      actorUserId: "system",
      action: "org_access.enabled",
    });

    const badPageSize = parseAuditFilterParams({ pageSize: "500" });
    expect(badPageSize.validationError).toBeTruthy();
    expect(badPageSize.filters.pageSize).toBe(25);

    const injectionAttempt = parseAuditFilterParams({
      q: "admin,action.eq.anything()",
    });
    expect(injectionAttempt.validationError).toBeTruthy();
    expect(injectionAttempt.filters.search).toBe("");

    const badRange = parseAuditFilterParams({
      from: "2026-12-10",
      to: "2026-12-01",
    });
    expect(badRange.validationError).toContain("Start date");
    expect(badRange.filters.dateFrom).toBe("");
    expect(badRange.filters.dateTo).toBe("");
  });

  it("rejects sensitive audit keys at write time and redacts them on read", () => {
    for (const badKey of [
      "access_token",
      "refresh_token",
      "invitation_token",
      "api_key",
      "session_cookie",
      "service_role_key",
      "email",
      "phone",
    ]) {
      expect(auditMetadataSchema.safeParse({ [badKey]: "sensitive-value" }).success).toBe(false);
    }

    expect(
      sanitizeAuditMetadata({
        module_id: "commercial-fixture",
        access_token: "secret-jwt",
        refresh_token: "secret-refresh",
        api_key: "sk_live_123",
        session_cookie: "abc",
        custom_token_field: "xyz",
        email: "user@example.com",
        nested: { foo: "bar" },
      }),
    ).toEqual({
      module_id: "commercial-fixture",
      access_token: "[REDACTED]",
      refresh_token: "[REDACTED]",
      api_key: "[REDACTED]",
      session_cookie: "[REDACTED]",
      custom_token_field: "[REDACTED]",
      email: "[REDACTED]",
      nested: "[COMPLEX_REDACTED]",
    });
  });
});

describe("Production configuration & test fixture guard", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("blocks development test fixtures when NODE_ENV is production or STRICT_ENV_VALIDATION is true", () => {
    expect(() =>
      parseServerEnv({
        NODE_ENV: "production",
        ENABLE_COMMERCIAL_TEST_FIXTURE: "1",
        DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
      }),
    ).toThrowError(EnvValidationError);

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ENABLE_COMMERCIAL_TEST_FIXTURE", "1");
    expect(getDeploymentModuleRegistry().isModuleInstalled("commercial-fixture")).toBe(false);

    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("STRICT_ENV_VALIDATION", "true");
    vi.stubEnv("ENABLE_COMMERCIAL_TEST_FIXTURE", "1");
    expect(getDeploymentModuleRegistry().isModuleInstalled("commercial-fixture")).toBe(false);
  });
});

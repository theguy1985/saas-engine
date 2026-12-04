import { z } from "zod";
import type { DiagnosticSubsystem, ReadinessCheckState } from "../supabase/health";
import { checkCatalogModuleConsistency } from "./catalog";
import type {
  CatalogProductStatus,
  ModuleDistribution,
  ModuleStatus,
  PlatformCatalogProduct,
  ProductModuleManifest,
} from "./contracts";

export type OperationalHealthState = "healthy" | "degraded" | "unavailable" | "not_checked";

export interface OperationalHealthIndicator {
  id:
    | "liveness"
    | "readiness"
    | "database"
    | "supabase_auth"
    | "configuration"
    | "registry"
    | "catalog"
    | "recent_errors";
  label: string;
  state: OperationalHealthState;
  summary: string;
  detail: string;
  latencyMs: number | null;
}

export interface OperationalHealthSummary {
  checkedAt: string;
  overallState: OperationalHealthState;
  indicators: OperationalHealthIndicator[];
}

export interface BuildOperationalHealthInput {
  checkedAt: string;
  livenessOk: boolean;
  diagnostics: {
    status: "ready" | "degraded" | "unhealthy";
    checks: {
      configuration: "ok" | "error";
      supabase_auth: ReadinessCheckState;
      database: ReadinessCheckState;
    };
    subsystems: readonly DiagnosticSubsystem[];
  } | null;
  diagnosticsError?: boolean;
  adminEnvValid: boolean;
  adminAllowlistConfigured: boolean;
  registryHealthy: boolean;
  installedModuleCount: number;
  registryError?: string | null;
  catalogChecked: boolean;
  catalogIssueCount: number;
  recentErrorCount: number | null;
}

function mapReadinessSubsystemState(
  state: ReadinessCheckState | undefined,
  fallbackChecked: boolean,
): OperationalHealthState {
  if (!fallbackChecked || state === undefined) {
    return "not_checked";
  }
  if (state === "ok") {
    return "healthy";
  }
  if (state === "not_configured") {
    return "degraded";
  }
  return "unavailable";
}

/**
 * Pure operational health aggregator distinguishing process liveness from
 * dependency readiness while isolating failures in optional checks.
 */
export function buildOperationalHealthSummary(
  input: BuildOperationalHealthInput,
): OperationalHealthSummary {
  const diagnosticsAvailable = input.diagnostics !== null && !input.diagnosticsError;
  const dbSubsystem = input.diagnostics?.subsystems.find((s) => s.id === "database");
  const authSubsystem = input.diagnostics?.subsystems.find((s) => s.id === "supabase_auth");
  const configSubsystem = input.diagnostics?.subsystems.find((s) => s.id === "configuration");

  const livenessIndicator: OperationalHealthIndicator = {
    id: "liveness",
    label: "Application Liveness",
    state: input.livenessOk ? "healthy" : "unavailable",
    summary: input.livenessOk ? "Console process responsive" : "Process liveness check failed",
    detail: input.livenessOk
      ? "GET /api/health reports live App Router request handling."
      : "Application runtime failed basic liveness verification.",
    latencyMs: 0,
  };

  let readinessState: OperationalHealthState = "not_checked";
  let readinessSummary = "Readiness probe unavailable";
  let readinessDetail = "Readiness checks did not complete within the diagnostic boundary.";

  if (diagnosticsAvailable && input.diagnostics) {
    if (input.diagnostics.status === "ready") {
      readinessState = "healthy";
      readinessSummary = "Ready to serve traffic";
      readinessDetail = "Required configuration, auth API, and database probes succeeded.";
    } else if (input.diagnostics.status === "degraded") {
      readinessState = "degraded";
      readinessSummary = "Running in partial/degraded configuration";
      readinessDetail = "One or more optional/unconfigured dependencies reported not_configured.";
    } else {
      readinessState = "unavailable";
      readinessSummary = "Unhealthy dependency detected";
      readinessDetail = "GET /api/health/ready returns HTTP 503 until dependencies recover.";
    }
  }

  const databaseState = mapReadinessSubsystemState(
    input.diagnostics?.checks.database,
    diagnosticsAvailable,
  );
  const authState = mapReadinessSubsystemState(
    input.diagnostics?.checks.supabase_auth,
    diagnosticsAvailable,
  );

  let configState: OperationalHealthState = "healthy";
  let configSummary = "Environment configuration valid";
  let configDetail = input.adminAllowlistConfigured
    ? "Public, server, and bootstrap allowlist schemas validated cleanly."
    : "Public and server schemas valid (bootstrap allowlist currently empty).";

  if (!diagnosticsAvailable) {
    configState = input.adminEnvValid ? "not_checked" : "unavailable";
    configSummary = input.adminEnvValid
      ? "Core env probe not checked"
      : "Platform admin env invalid";
    configDetail = input.adminEnvValid
      ? "Runtime diagnostics unavailable to verify core environment schemas."
      : "PLATFORM_ADMIN_EMAIL_ALLOWLIST failed Zod validation (check server logs for field paths).";
  } else if (input.diagnostics?.checks.configuration === "error" || !input.adminEnvValid) {
    configState = "unavailable";
    configSummary = "Configuration validation error";
    configDetail =
      configSubsystem?.state === "error"
        ? configSubsystem.detail
        : "One or more server environment variables failed validation (see server logs).";
  }

  const registryIndicator: OperationalHealthIndicator = {
    id: "registry",
    label: "Product Registry",
    state: input.registryHealthy ? "healthy" : "unavailable",
    summary: input.registryHealthy
      ? `${input.installedModuleCount} static module(s) registered`
      : "Module registry validation failed",
    detail: input.registryHealthy
      ? "Compiled deployment manifest registry passed schema, ID, and route checks."
      : (input.registryError ?? "Deployment module registry failed validation."),
    latencyMs: 0,
  };

  let catalogState: OperationalHealthState = "not_checked";
  let catalogSummary = "Catalog consistency not checked";
  let catalogDetail = "Unable to query platform catalog state from PostgreSQL.";
  if (input.catalogChecked) {
    if (input.catalogIssueCount === 0) {
      catalogState = "healthy";
      catalogSummary = "Catalog & registry aligned";
      catalogDetail = "All installed modules and catalog records passed consistency checks.";
    } else {
      catalogState = "degraded";
      catalogSummary = `${input.catalogIssueCount} diagnostic issue(s) found`;
      catalogDetail =
        "Review Product Registry & Catalog Diagnostics for actionable remediation guidance.";
    }
  }

  let recentErrorState: OperationalHealthState = "not_checked";
  let recentErrorSummary = "Recent audit signals not checked";
  let recentErrorDetail = "Could not retrieve recent denied/error events from audit history.";
  if (input.recentErrorCount !== null) {
    if (input.recentErrorCount === 0) {
      recentErrorState = "healthy";
      recentErrorSummary = "No recent operational denials";
      recentErrorDetail = "Zero recent `.denied` / failure audit events in inspection window.";
    } else {
      recentErrorState = "degraded";
      recentErrorSummary = `${input.recentErrorCount} recent denied/error event(s)`;
      recentErrorDetail =
        "Denied platform admin authorization or operational failure events recorded in audit log.";
    }
  }

  const indicators: OperationalHealthIndicator[] = [
    livenessIndicator,
    {
      id: "readiness",
      label: "Application Readiness",
      state: readinessState,
      summary: readinessSummary,
      detail: readinessDetail,
      latencyMs: null,
    },
    {
      id: "database",
      label: "PostgreSQL Database",
      state: databaseState,
      summary:
        databaseState === "healthy"
          ? "SELECT 1 verified"
          : databaseState === "degraded"
            ? "Database URL not configured"
            : databaseState === "not_checked"
              ? "Database readiness not checked"
              : "Database unreachable or failing",
      detail: dbSubsystem?.detail ?? "Database probe did not return diagnostic details.",
      latencyMs: dbSubsystem?.latencyMs ?? null,
    },
    {
      id: "supabase_auth",
      label: "Supabase Auth API",
      state: authState,
      summary:
        authState === "healthy"
          ? "Auth health endpoint healthy"
          : authState === "degraded"
            ? "Supabase Auth not configured"
            : authState === "not_checked"
              ? "Supabase Auth not checked"
              : "Supabase Auth unreachable or failing",
      detail: authSubsystem?.detail ?? "Supabase Auth health probe did not return details.",
      latencyMs: authSubsystem?.latencyMs ?? null,
    },
    {
      id: "configuration",
      label: "Environment Configuration",
      state: configState,
      summary: configSummary,
      detail: configDetail,
      latencyMs: 0,
    },
    registryIndicator,
    {
      id: "catalog",
      label: "Catalog Consistency",
      state: catalogState,
      summary: catalogSummary,
      detail: catalogDetail,
      latencyMs: null,
    },
    {
      id: "recent_errors",
      label: "Recent Operational Errors",
      state: recentErrorState,
      summary: recentErrorSummary,
      detail: recentErrorDetail,
      latencyMs: null,
    },
  ];

  // Overall state degrades cleanly without collapsing liveness when optional signals degrade.
  const hasCriticalFailure =
    livenessIndicator.state === "unavailable" ||
    readinessState === "unavailable" ||
    configState === "unavailable" ||
    registryIndicator.state === "unavailable";
  const hasDegradedSignal = indicators.some(
    (ind) => ind.state === "degraded" || ind.state === "unavailable" || ind.state === "not_checked",
  );

  const overallState: OperationalHealthState = hasCriticalFailure
    ? "unavailable"
    : hasDegradedSignal
      ? "degraded"
      : "healthy";

  return {
    checkedAt: input.checkedAt,
    overallState,
    indicators,
  };
}

export const AUDIT_PAGE_SIZE_DEFAULT = 25;
export const AUDIT_PAGE_SIZE_MAX = 50;

const SAFE_IDENTIFIER_FILTER_REGEX = /^[a-zA-Z0-9._:/-]*$/;
const SAFE_SEARCH_REGEX = /^[a-zA-Z0-9 .@:_/-]*$/;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const uuidOrSystemActorSchema = z
  .string()
  .trim()
  .refine(
    (value) => value === "" || value === "system" || z.string().uuid().safeParse(value).success,
    "Invalid actor filter.",
  );

export const auditFilterSchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(AUDIT_PAGE_SIZE_MAX)
    .default(AUDIT_PAGE_SIZE_DEFAULT),
  actorUserId: uuidOrSystemActorSchema.default(""),
  action: z
    .string()
    .trim()
    .max(80, "Action filter too long.")
    .regex(SAFE_IDENTIFIER_FILTER_REGEX, "Invalid characters in action filter.")
    .default(""),
  targetType: z
    .string()
    .trim()
    .max(64, "Target type filter too long.")
    .regex(SAFE_IDENTIFIER_FILTER_REGEX, "Invalid characters in target type filter.")
    .default(""),
  targetId: z
    .string()
    .trim()
    .max(128, "Target identifier filter too long.")
    .regex(SAFE_IDENTIFIER_FILTER_REGEX, "Invalid characters in target identifier filter.")
    .default(""),
  dateFrom: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || (DATE_ONLY_REGEX.test(value) && !Number.isNaN(Date.parse(value))),
      "Invalid start date (expected YYYY-MM-DD).",
    )
    .default(""),
  dateTo: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || (DATE_ONLY_REGEX.test(value) && !Number.isNaN(Date.parse(value))),
      "Invalid end date (expected YYYY-MM-DD).",
    )
    .default(""),
  search: z
    .string()
    .trim()
    .max(80, "Search query must be 80 characters or fewer.")
    .regex(SAFE_SEARCH_REGEX, "Search query contains unsupported characters.")
    .default(""),
  eventId: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || z.string().uuid().safeParse(value).success,
      "Invalid audit event identifier.",
    )
    .default(""),
});

export type AuditFilterInput = z.infer<typeof auditFilterSchema>;

export interface ParsedAuditFilterResult {
  filters: AuditFilterInput;
  validationError: string | null;
}

function readSingleParam(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

/**
 * Parses and strictly constrains audit log URL/search filters so untrusted inputs
 * never produce unbounded scans, SQL injection vectors, or invalid ranges.
 */
export function parseAuditFilterParams(
  rawParams: Record<string, string | string[] | undefined>,
): ParsedAuditFilterResult {
  const candidate = {
    page: readSingleParam(rawParams.page) || "1",
    pageSize: readSingleParam(rawParams.pageSize) || String(AUDIT_PAGE_SIZE_DEFAULT),
    actorUserId: readSingleParam(rawParams.actor),
    action: readSingleParam(rawParams.action),
    targetType: readSingleParam(rawParams.targetType),
    targetId: readSingleParam(rawParams.targetId),
    dateFrom: readSingleParam(rawParams.from),
    dateTo: readSingleParam(rawParams.to),
    search: readSingleParam(rawParams.q),
    eventId: readSingleParam(rawParams.event),
  };

  const parsed = auditFilterSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      filters: auditFilterSchema.parse({}),
      validationError: parsed.error.issues[0]?.message ?? "Invalid audit filter parameters.",
    };
  }

  if (parsed.data.dateFrom && parsed.data.dateTo && parsed.data.dateFrom > parsed.data.dateTo) {
    return {
      filters: {
        ...parsed.data,
        dateFrom: "",
        dateTo: "",
        page: 1,
      },
      validationError: "Start date must be on or before end date.",
    };
  }

  return {
    filters: parsed.data,
    validationError: null,
  };
}

export type ProductDiagnosticIssueCode =
  | "missing_installed_module"
  | "module_disabled"
  | "commercial_missing_catalog"
  | "internal_module_in_catalog"
  | "duplicate_or_conflicting_mapping"
  | "invalid_product_metadata"
  | "retired_product_with_active_access"
  | "published_not_operationally_available"
  | "published_no_enabled_organizations";

export interface ProductDiagnosticIssue {
  code: ProductDiagnosticIssueCode;
  severity: "error" | "warning";
  moduleId: string;
  productId: string | null;
  title: string;
  whatIsWrong: string;
  whyItMatters: string;
  recommendedAction: string;
  resolutionPath: "admin_ui" | "deployment_or_migration";
}

export interface ProductAccessCountSummary {
  productId: string;
  enabledCount: number;
  suspendedCount: number;
  revokedCount: number;
}

export interface ProductDiagnosticRow {
  moduleId: string;
  productId: string | null;
  productName: string;
  distribution: ModuleDistribution | "unknown";
  installed: boolean;
  registryEnabled: boolean;
  moduleStatus: ModuleStatus | null;
  catalogStatus: CatalogProductStatus | "missing";
  enabledOrgCount: number;
  suspendedOrgCount: number;
  revokedOrgCount: number;
  diagnosticStatus: "healthy" | "warning" | "error";
  issueCodes: ProductDiagnosticIssueCode[];
}

export interface ProductDiagnosticsReport {
  rows: ProductDiagnosticRow[];
  issues: ProductDiagnosticIssue[];
  summary: {
    installedCount: number;
    commercialCount: number;
    internalCount: number;
    publishedCount: number;
    errorCount: number;
    warningCount: number;
  };
}

/**
 * Pure diagnostics engine comparing compiled deployment module manifests,
 * `public.platform_products`, and aggregate `public.organization_product_access`
 * counts while producing non-destructive remediation guidance.
 */
export function buildProductRegistryDiagnostics(input: {
  registeredModules: readonly ProductModuleManifest[];
  catalogProducts: readonly PlatformCatalogProduct[];
  accessSummaries: readonly ProductAccessCountSummary[];
}): ProductDiagnosticsReport {
  const issues: ProductDiagnosticIssue[] = [];
  const moduleById = new Map<string, ProductModuleManifest>();
  const duplicateModuleIds = new Set<string>();

  for (const mod of input.registeredModules) {
    if (moduleById.has(mod.id)) {
      duplicateModuleIds.add(mod.id);
    } else {
      moduleById.set(mod.id, mod);
    }
  }

  const productsByModuleId = new Map<string, PlatformCatalogProduct[]>();
  for (const product of input.catalogProducts) {
    const group = productsByModuleId.get(product.moduleId) ?? [];
    group.push(product);
    productsByModuleId.set(product.moduleId, group);
  }

  const accessByProductId = new Map(input.accessSummaries.map((item) => [item.productId, item]));
  const allModuleIds = new Set<string>([...moduleById.keys(), ...productsByModuleId.keys()]);
  const rows: ProductDiagnosticRow[] = [];

  for (const moduleId of Array.from(allModuleIds).sort()) {
    const mod = moduleById.get(moduleId);
    const matchingProducts = productsByModuleId.get(moduleId) ?? [];
    const primaryProduct = matchingProducts[0] ?? null;
    const accessSummary = primaryProduct ? accessByProductId.get(primaryProduct.id) : undefined;
    const enabledOrgCount = accessSummary?.enabledCount ?? 0;
    const suspendedOrgCount = accessSummary?.suspendedCount ?? 0;
    const revokedOrgCount = accessSummary?.revokedCount ?? 0;

    const rowIssues: ProductDiagnosticIssue[] = [];

    if (duplicateModuleIds.has(moduleId) || matchingProducts.length > 1) {
      rowIssues.push({
        code: "duplicate_or_conflicting_mapping",
        severity: "error",
        moduleId,
        productId: primaryProduct?.id ?? null,
        title: "Duplicate or conflicting module/catalog mapping",
        whatIsWrong: `Module "${moduleId}" appears multiple times across registered manifests or catalog rows.`,
        whyItMatters:
          "Ambiguous mappings can cause deterministic access checks and navigation resolution to target the wrong record.",
        recommendedAction:
          "Deduplicate the static module manifest in code or consolidate conflicting catalog rows via SQL migration.",
        resolutionPath: "deployment_or_migration",
      });
    }

    if (mod && mod.distribution === "commercial" && matchingProducts.length === 0) {
      rowIssues.push({
        code: "commercial_missing_catalog",
        severity: "warning",
        moduleId,
        productId: null,
        title: "Commercial module has no catalog entry",
        whatIsWrong: `Commercial module "${moduleId}" is installed in this deployment but has no record in platform_products.`,
        whyItMatters:
          "Customers cannot discover the product in /products and operators cannot grant organization access until published.",
        recommendedAction:
          "Create a draft or publish this commercial module under Catalog Management.",
        resolutionPath: "admin_ui",
      });
    }

    if (mod && mod.status === "disabled") {
      rowIssues.push({
        code: "module_disabled",
        severity: primaryProduct?.status === "published" ? "error" : "warning",
        moduleId,
        productId: primaryProduct?.id ?? null,
        title: "Registered module is disabled",
        whatIsWrong: `Module "${moduleId}" is compiled in this deployment with status "disabled".`,
        whyItMatters:
          "Disabled modules fail closed for all organization routes and navigation items even when tenant access rows exist.",
        recommendedAction:
          "Re-enable the module manifest in application code if intentional availability is desired, or retire its catalog entry.",
        resolutionPath: "deployment_or_migration",
      });
    }

    for (const product of matchingProducts) {
      if (!product.name.trim() || product.name.trim().length > 120) {
        rowIssues.push({
          code: "invalid_product_metadata",
          severity: "error",
          moduleId,
          productId: product.id,
          title: "Invalid catalog product metadata",
          whatIsWrong: `Catalog entry for "${moduleId}" has missing or oversized display metadata.`,
          whyItMatters:
            "Customer catalog cards and operator access panels rely on validated catalog titles.",
          recommendedAction: "Update the product display name and metadata in the Catalog UI.",
          resolutionPath: "admin_ui",
        });
      }

      const consistency = checkCatalogModuleConsistency({
        product,
        registeredModule: mod,
      });

      if (!consistency.consistent) {
        if (consistency.reason === "missing_installed_module") {
          rowIssues.push({
            code: "missing_installed_module",
            severity: product.status === "retired" ? "warning" : "error",
            moduleId,
            productId: product.id,
            title: "Catalog product references missing module",
            whatIsWrong: consistency.message,
            whyItMatters:
              "Customers fail closed with module_not_installed because no executable module code exists in this deployment.",
            recommendedAction:
              "Deploy the matching static module or retire the orphaned catalog product.",
            resolutionPath: product.status === "retired" ? "admin_ui" : "deployment_or_migration",
          });
        } else if (consistency.reason === "internal_module_in_catalog") {
          rowIssues.push({
            code: "internal_module_in_catalog",
            severity: "error",
            moduleId,
            productId: product.id,
            title: "Internal module present in commercial catalog",
            whatIsWrong: consistency.message,
            whyItMatters:
              "Internal reference modules must operate unconditionally for tenants and never require commercial product access.",
            recommendedAction:
              "Retire the catalog entry via Catalog Admin (or clean up in migration) without disrupting the internal module.",
            resolutionPath: "admin_ui",
          });
        }

        if (product.status === "published") {
          rowIssues.push({
            code: "published_not_operationally_available",
            severity: "error",
            moduleId,
            productId: product.id,
            title: "Published product is not operationally available",
            whatIsWrong: `Catalog product "${product.name}" is published, but module "${moduleId}" fails deployment consistency (${consistency.reason}).`,
            whyItMatters:
              "Organizations expecting access cannot open the product route because runtime access gates fail closed.",
            recommendedAction:
              "Restore the installed commercial module in deployment or retire the catalog entry in Catalog Admin.",
            resolutionPath: "deployment_or_migration",
          });
        }
      } else if (product.status === "published") {
        const prodAccess = accessByProductId.get(product.id);
        if ((prodAccess?.enabledCount ?? 0) === 0) {
          rowIssues.push({
            code: "published_no_enabled_organizations",
            severity: "warning",
            moduleId,
            productId: product.id,
            title: "Published product has no enabled organizations",
            whatIsWrong: `Catalog product "${product.name}" is published, but zero customer organizations currently hold enabled access.`,
            whyItMatters:
              "Customer organizations see the product as Not Enabled in /products until an operator enables tenant access.",
            recommendedAction:
              "Enable access for target organizations under Tenant Access if ready for onboarding.",
            resolutionPath: "admin_ui",
          });
        }
      }

      if (product.status === "retired") {
        const prodAccess = accessByProductId.get(product.id);
        const lingeringCount = (prodAccess?.enabledCount ?? 0) + (prodAccess?.suspendedCount ?? 0);
        if (lingeringCount > 0) {
          rowIssues.push({
            code: "retired_product_with_active_access",
            severity: "warning",
            moduleId,
            productId: product.id,
            title: "Retired catalog product still has non-revoked org access",
            whatIsWrong: `Retired product "${product.name}" still has ${lingeringCount} organization access record(s) in enabled or suspended state.`,
            whyItMatters:
              "While fail-closed access blocks retired products, lingering enabled/suspended rows clutter operational audits.",
            recommendedAction:
              "Review affected tenants under Tenant Access and revoke obsolete organization access records.",
            resolutionPath: "admin_ui",
          });
        }
      }
    }

    const rowErrors = rowIssues.some((issue) => issue.severity === "error");
    const rowWarnings = rowIssues.some((issue) => issue.severity === "warning");

    rows.push({
      moduleId,
      productId: primaryProduct?.id ?? null,
      productName: primaryProduct?.name ?? mod?.name ?? moduleId,
      distribution: mod?.distribution ?? "unknown",
      installed: Boolean(mod),
      registryEnabled: Boolean(mod && mod.status !== "disabled"),
      moduleStatus: mod?.status ?? null,
      catalogStatus: primaryProduct?.status ?? "missing",
      enabledOrgCount,
      suspendedOrgCount,
      revokedOrgCount,
      diagnosticStatus: rowErrors ? "error" : rowWarnings ? "warning" : "healthy",
      issueCodes: rowIssues.map((issue) => issue.code),
    });

    issues.push(...rowIssues);
  }

  return {
    rows,
    issues,
    summary: {
      installedCount: input.registeredModules.length,
      commercialCount: input.registeredModules.filter((m) => m.distribution === "commercial")
        .length,
      internalCount: input.registeredModules.filter((m) => m.distribution === "internal").length,
      publishedCount: input.catalogProducts.filter((p) => p.status === "published").length,
      errorCount: issues.filter((i) => i.severity === "error").length,
      warningCount: issues.filter((i) => i.severity === "warning").length,
    },
  };
}

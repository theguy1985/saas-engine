import { z } from "zod";
import type {
  CatalogProductStatus,
  DatabaseErrorLike,
  OrganizationProductAccessStatus,
  PlatformAdminRole,
  PlatformAdminStatus,
} from "./contracts";

export const PLATFORM_ADMIN_ROLE_LABELS: Record<PlatformAdminRole, string> = {
  super_admin: "Super Admin",
  operator: "Operator",
};

export function canAccessPlatformAdmin(role: PlatformAdminRole | null): boolean {
  return role === "super_admin" || role === "operator";
}

export function canManagePlatformCatalog(role: PlatformAdminRole | null): boolean {
  return role === "super_admin";
}

export function canManageOrganizationAccess(role: PlatformAdminRole | null): boolean {
  return role === "super_admin" || role === "operator";
}

export function canManagePlatformAdmins(role: PlatformAdminRole | null): boolean {
  return role === "super_admin";
}

export type BootstrapEligibilityResult =
  | { eligible: true; reason: "eligible_for_bootstrap" | "already_active" }
  | {
      eligible: false;
      reason: "unauthenticated" | "email_unverified" | "not_in_allowlist" | "revoked_record_exists";
    };

/**
 * Pure bootstrap eligibility check verifying authenticated + verified email
 * identity against the normalized server allowlist without permitting automatic
 * reactivation of previously revoked administrators.
 */
export function evaluateBootstrapEligibility(input: {
  authenticated: boolean;
  email: string | null;
  emailConfirmedAt: string | null;
  allowlist: readonly string[];
  existingAdminStatus: PlatformAdminStatus | null;
}): BootstrapEligibilityResult {
  if (!input.authenticated) {
    return { eligible: false, reason: "unauthenticated" };
  }

  if (!input.email || !input.emailConfirmedAt) {
    return { eligible: false, reason: "email_unverified" };
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  if (input.allowlist.length === 0 || !input.allowlist.includes(normalizedEmail)) {
    return { eligible: false, reason: "not_in_allowlist" };
  }

  if (input.existingAdminStatus === "revoked") {
    return { eligible: false, reason: "revoked_record_exists" };
  }

  if (input.existingAdminStatus === "active") {
    return { eligible: true, reason: "already_active" };
  }

  return { eligible: true, reason: "eligible_for_bootstrap" };
}

export function canTransitionCatalogProductStatus(
  currentStatus: CatalogProductStatus | null,
  nextStatus: CatalogProductStatus,
): boolean {
  if (currentStatus === null) {
    return nextStatus === "draft" || nextStatus === "published";
  }
  if (currentStatus === "draft") {
    return nextStatus === "draft" || nextStatus === "published" || nextStatus === "retired";
  }
  if (currentStatus === "published") {
    return nextStatus === "published" || nextStatus === "retired";
  }
  return false;
}

export function canTransitionOrganizationAccessStatus(
  currentStatus: OrganizationProductAccessStatus | null,
  nextStatus: OrganizationProductAccessStatus,
): boolean {
  if (currentStatus === null) {
    return nextStatus === "enabled";
  }
  if (currentStatus === nextStatus) {
    return false;
  }
  if (currentStatus === "enabled") {
    return nextStatus === "suspended" || nextStatus === "revoked";
  }
  if (currentStatus === "suspended") {
    return nextStatus === "enabled" || nextStatus === "revoked";
  }
  if (currentStatus === "revoked") {
    return nextStatus === "enabled";
  }
  return false;
}

const DISALLOWED_AUDIT_METADATA_TOKENS = new Set([
  "email",
  "phone",
  "address",
  "ssn",
  "passwd",
  "jwt",
  "bearer",
]);

const SENSITIVE_KEY_COMPACT_FRAGMENTS = [
  "password",
  "secret",
  "token",
  "apikey",
  "servicerole",
  "cookie",
  "allowlist",
  "privatekey",
  "authorization",
  "credential",
] as const;

export function isSensitiveAuditMetadataKey(key: string): boolean {
  const lowered = key.trim().toLowerCase();
  const canonicalTokens = lowered
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .split("_")
    .filter(Boolean);
  const compact = lowered.replace(/[^a-z0-9]+/g, "");

  if (DISALLOWED_AUDIT_METADATA_TOKENS.has(compact)) {
    return true;
  }
  if (canonicalTokens.some((token) => DISALLOWED_AUDIT_METADATA_TOKENS.has(token))) {
    return true;
  }
  return SENSITIVE_KEY_COMPACT_FRAGMENTS.some((fragment) => compact.includes(fragment));
}

export function sanitizeAuditMetadata(
  raw: unknown,
): Record<string, string | number | boolean | null> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }

  const sanitized: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (isSensitiveAuditMetadataKey(key)) {
      sanitized[key] = "[REDACTED]";
      continue;
    }

    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      sanitized[key] =
        typeof value === "string" && value.length > 200 ? `${value.slice(0, 197)}...` : value;
    } else {
      sanitized[key] = "[COMPLEX_REDACTED]";
    }
  }
  return sanitized;
}

export const auditMetadataSchema = z
  .record(
    z.string().trim().min(1).max(48),
    z.union([z.string().max(160), z.number(), z.boolean(), z.null()]),
  )
  .refine(
    (record) =>
      Object.keys(record).length <= 16 &&
      Object.keys(record).every((key) => !isSensitiveAuditMetadataKey(key)),
    {
      message: "Audit metadata contains disallowed keys or exceeds field limits.",
    },
  );

export const savePlatformProductSchema = z.object({
  moduleId: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9-]{1,47}$/, "Invalid module identifier."),
  name: z
    .string()
    .trim()
    .min(1, "Product name is required.")
    .max(120, "Product name must be 120 characters or fewer."),
  description: z.string().trim().max(2000, "Description must be 2000 characters or fewer."),
  targetStatus: z.enum(["draft", "published", "retired"]),
});

export const setOrganizationProductAccessSchema = z.object({
  organizationId: z.string().uuid("Invalid organization identifier."),
  productId: z.string().uuid("Invalid catalog product identifier."),
  targetStatus: z.enum(["enabled", "suspended", "revoked"]),
  confirmed: z.boolean().optional(),
});

export const grantPlatformAdminSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid verified user email address."),
  role: z.enum(["super_admin", "operator"]),
});

export const managePlatformAdminSchema = z.object({
  adminId: z.string().uuid("Invalid administrator identifier."),
  operation: z.enum(["set_role", "revoke", "reactivate"]),
  nextRole: z.enum(["super_admin", "operator"]).optional(),
});

/**
 * Maps PostgreSQL platform administration errors without leaking allowlist emails,
 * credentials, or internal SQL schema details.
 */
export function mapPlatformAdminError(
  error: DatabaseErrorLike | null | undefined,
  fallback: string = "Unable to complete platform administration operation.",
): string {
  if (!error) {
    return fallback;
  }

  const msg = (error.message ?? "").toLowerCase();

  if (msg.includes("least one active super_admin")) {
    return "The platform must retain at least one active super_admin.";
  }

  if (msg.includes("retired catalog products")) {
    return "Retired catalog products cannot transition back to draft or published.";
  }

  if (msg.includes("revert to draft")) {
    return "Published catalog products cannot revert to draft; retire the product instead.";
  }

  if (msg.includes("only published commercial products")) {
    return "Only published commercial products can be enabled for customer organizations.";
  }

  if (msg.includes("has not been enabled")) {
    return "Access can only be suspended or revoked after it has been enabled.";
  }

  if (msg.includes("verified email address")) {
    return "The target user account must exist and have a verified email address.";
  }

  if (msg.includes("reactivate explicitly")) {
    return "A revoked administrator record already exists for this user. Reactivate it instead.";
  }

  if (msg.includes("revoked administrator records cannot be reactivated via bootstrap")) {
    return "This administrator account was revoked and cannot be reactivated through bootstrap.";
  }

  if (error.code === "23P01" || msg.includes("no_overlapping_published_prices")) {
    return "A published price already exists for this plan, interval, and currency during that effective window.";
  }

  if (msg.includes("iso 4217") || msg.includes("iso_4217") || msg.includes("currency")) {
    return "Currency must be an active ISO 4217 currency code.";
  }

  if (msg.includes("only draft") && msg.includes("price")) {
    return "Only draft plan prices can be edited.";
  }

  if (msg.includes("only draft") && msg.includes("plan")) {
    return "Only draft product plans can be edited.";
  }

  if (
    msg.includes("immutable") ||
    msg.includes("cannot revert") ||
    msg.includes("retired plans") ||
    msg.includes("retired prices")
  ) {
    return "Published and retired plans or prices cannot be modified or reverted to draft.";
  }

  if (msg.includes("internal") && msg.includes("plan")) {
    return "Internal reference modules cannot define commercial plans.";
  }

  if (error.code === "22023") {
    return "The submitted platform input failed validation.";
  }

  if (error.code === "23514") {
    return "The submitted platform values violate domain constraints.";
  }

  if (error.code === "23505") {
    return "A matching record already exists.";
  }

  if (error.code === "42501") {
    return "You do not have platform administrator permissions for this action.";
  }

  if (error.code === "P0002") {
    return "The requested platform resource could not be found.";
  }

  return fallback;
}

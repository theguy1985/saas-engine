import type { Database } from "@/types/database.types";
import type { OrganizationRole } from "../organizations/roles";

export type PlatformCapability = "auth" | "organizations" | "active-organization" | "rls-database";

export type ModuleDistribution = "internal" | "commercial";

export type ModuleStatus = "active" | "beta" | "deprecated" | "disabled";

export type ModuleIconName = "folder-kanban" | "boxes" | "layout-grid" | "layers";

export type CatalogProductStatus = Database["public"]["Enums"]["catalog_product_status"];
export type OrganizationProductAccessStatus =
  Database["public"]["Enums"]["organization_product_access_status"];

export interface ProductNavigationItem {
  id: string;
  label: string;
  href: string;
  icon: ModuleIconName;
  description?: string;
}

export interface ProductModuleManifest {
  id: string;
  name: string;
  description: string;
  version: string;
  distribution: ModuleDistribution;
  baseRoute: string;
  icon: ModuleIconName;
  status: ModuleStatus;
  requiredCapabilities: readonly PlatformCapability[];
  navigation: readonly ProductNavigationItem[];
  metadata?: Readonly<Record<string, string>>;
}

export interface PlatformCatalogProduct {
  id: string;
  moduleId: string;
  name: string;
  description: string | null;
  status: CatalogProductStatus;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationProductAccessRecord {
  id: string;
  organizationId: string;
  productId: string;
  status: OrganizationProductAccessStatus;
  enabledAt: string | null;
  suspendedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ComposedNavigationItem {
  id: string;
  label: string;
  href: string;
  icon: ModuleIconName;
  moduleId?: string;
  description?: string;
}

export interface ComposedNavigationGroup {
  id: "platform" | "products";
  label: string;
  items: readonly ComposedNavigationItem[];
}

export type ProductAccessReason =
  | "access_granted"
  | "module_not_installed"
  | "module_disabled"
  | "internal_module"
  | "product_not_published"
  | "product_suspended"
  | "product_revoked"
  | "organization_access_missing"
  | "organization_membership_required"
  | "unauthenticated";

export interface ProductAccessDecision {
  moduleId: string;
  distribution: ModuleDistribution | null;
  installed: boolean;
  allowed: boolean;
  reason: ProductAccessReason;
  organizationId: string | null;
  productId: string | null;
  accessStatus: OrganizationProductAccessStatus | null;
}

export type CatalogConsistencyIssueReason =
  "missing_installed_module" | "internal_module_in_catalog" | "module_disabled";

export type CatalogModuleConsistencyResult =
  | {
      consistent: true;
      module: ProductModuleManifest;
      product: PlatformCatalogProduct;
    }
  | {
      consistent: false;
      reason: CatalogConsistencyIssueReason;
      moduleId: string;
      message: string;
    };

export interface CustomerCatalogProductItem {
  id: string;
  moduleId: string;
  name: string;
  description: string | null;
  baseRoute: string;
  decision: ProductAccessDecision;
}

export type PlatformAdminRole = Database["public"]["Enums"]["platform_admin_role"];
export type PlatformAdminStatus = Database["public"]["Enums"]["platform_admin_status"];

/**
 * Architectural boundary separating internal SaaS platform operators from
 * customer organization roles (`owner` / `admin` / `member`).
 * Organization ownership never grants platform administration privileges.
 */
export interface PlatformAdminContext {
  isPlatformAdmin: boolean;
  adminId: string | null;
  userId: string | null;
  adminRole: PlatformAdminRole | null;
  status: PlatformAdminStatus | null;
}

export interface AdminAdministratorSummary {
  id: string;
  userId: string;
  email: string;
  displayName: string | null;
  role: PlatformAdminRole;
  status: PlatformAdminStatus;
  createdAt: string;
  updatedAt: string;
  revokedAt: string | null;
}

export type PlatformOrganizationRole = OrganizationRole;

export interface DatabaseErrorLike {
  code?: string;
  message?: string;
}

export const PLATFORM_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Generates a normalized, lowercase hyphenated URL slug from a display name.
 */
export function generatePlatformSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/g, "");
}

import { z } from "zod";
import type {
  ComposedNavigationGroup,
  ComposedNavigationItem,
  ProductModuleManifest,
} from "./contracts";

const MODULE_ID_REGEX = /^[a-z][a-z0-9-]{1,47}$/;
const NAV_ID_REGEX = /^[a-z][a-z0-9._-]{1,63}$/;
const SEMVER_REGEX = /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/;

export const CORE_RESERVED_ROUTES = [
  "/",
  "/status",
  "/dashboard",
  "/profile",
  "/organizations",
  "/products",
  "/auth",
  "/api",
  "/invitations",
] as const;

export function isValidAppRelativeRoute(candidate: string): boolean {
  if (!candidate.startsWith("/") || candidate.startsWith("//")) {
    return false;
  }
  if (
    candidate.includes("://") ||
    candidate.includes("\\") ||
    candidate.includes("?") ||
    candidate.includes("#")
  ) {
    return false;
  }
  for (let i = 0; i < candidate.length; i += 1) {
    const code = candidate.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x20) {
      return false;
    }
  }
  if (candidate.length > 1 && candidate.endsWith("/")) {
    return false;
  }
  return true;
}

const appRelativeRouteSchema = z
  .string()
  .min(2, "Route must not be root '/'.")
  .max(120, "Route must be 120 characters or fewer.")
  .refine(isValidAppRelativeRoute, {
    message: "Route must be a normalized application-relative path starting with '/'.",
  });

export const moduleIconNameSchema = z.enum(["folder-kanban", "boxes", "layout-grid", "layers"]);

export const productNavigationItemSchema = z.object({
  id: z
    .string()
    .regex(NAV_ID_REGEX, "Navigation id must contain lowercase alphanumeric, '.', '_', or '-'."),
  label: z.string().trim().min(1, "Navigation label is required.").max(48),
  href: appRelativeRouteSchema,
  icon: moduleIconNameSchema,
  description: z.string().trim().max(160).optional(),
});

export const productModuleManifestSchema = z.object({
  id: z.string().regex(MODULE_ID_REGEX, "Module id must be 2–48 lowercase slug characters."),
  name: z.string().trim().min(1, "Module name is required.").max(64),
  description: z.string().trim().min(1, "Module description is required.").max(280),
  version: z.string().regex(SEMVER_REGEX, "Module version must follow semver (e.g. 1.0.0)."),
  distribution: z.enum(["internal", "commercial"]),
  baseRoute: appRelativeRouteSchema,
  icon: moduleIconNameSchema,
  status: z.enum(["active", "beta", "deprecated", "disabled"]),
  requiredCapabilities: z
    .array(z.enum(["auth", "organizations", "active-organization", "rls-database"]))
    .min(1, "Modules must declare at least one required platform capability."),
  navigation: z.array(productNavigationItemSchema),
  metadata: z.record(z.string(), z.string()).optional(),
});

export interface ProductModuleRegistry {
  readonly modules: readonly ProductModuleManifest[];
  listModules: () => readonly ProductModuleManifest[];
  listInternalModules: () => readonly ProductModuleManifest[];
  listCommercialModules: () => readonly ProductModuleManifest[];
  getModule: (moduleId: string) => ProductModuleManifest | undefined;
  isModuleInstalled: (moduleId: string) => boolean;
  getBaseRoutes: () => readonly string[];
}

function routesConflict(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/**
 * Validates and compiles a static list of product module manifests into an
 * immutable deployment registry, rejecting duplicate IDs, duplicate nav IDs,
 * and conflicting routes at module load time.
 */
export function createProductRegistry(
  manifests: readonly ProductModuleManifest[],
  reservedCoreRoutes: readonly string[] = CORE_RESERVED_ROUTES,
): ProductModuleRegistry {
  const seenModuleIds = new Set<string>();
  const seenNavIds = new Set<string>();
  const seenBaseRoutes: string[] = [];
  const seenNavHrefs = new Set<string>();
  const validatedModules: ProductModuleManifest[] = [];

  for (const manifest of manifests) {
    const parsed = productModuleManifestSchema.safeParse(manifest);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(
        `Invalid product module manifest "${manifest.id || "<unknown>"}": ${issue?.message ?? "validation failed"}`,
      );
    }

    if (seenModuleIds.has(manifest.id)) {
      throw new Error(`Duplicate product module registration rejected for id "${manifest.id}".`);
    }
    seenModuleIds.add(manifest.id);

    for (const coreRoute of reservedCoreRoutes) {
      if (coreRoute !== "/" && routesConflict(manifest.baseRoute, coreRoute)) {
        throw new Error(
          `Product module "${manifest.id}" baseRoute "${manifest.baseRoute}" conflicts with reserved platform route "${coreRoute}".`,
        );
      }
    }

    for (const existingBase of seenBaseRoutes) {
      if (routesConflict(manifest.baseRoute, existingBase)) {
        throw new Error(
          `Product module "${manifest.id}" baseRoute "${manifest.baseRoute}" conflicts with registered route "${existingBase}".`,
        );
      }
    }
    seenBaseRoutes.push(manifest.baseRoute);

    for (const navItem of manifest.navigation) {
      if (seenNavIds.has(navItem.id)) {
        throw new Error(
          `Duplicate navigation identifier "${navItem.id}" in module "${manifest.id}".`,
        );
      }
      seenNavIds.add(navItem.id);

      if (seenNavHrefs.has(navItem.href)) {
        throw new Error(
          `Conflicting navigation route "${navItem.href}" in module "${manifest.id}".`,
        );
      }
      seenNavHrefs.add(navItem.href);

      if (
        navItem.href !== manifest.baseRoute &&
        !navItem.href.startsWith(`${manifest.baseRoute}/`)
      ) {
        throw new Error(
          `Navigation href "${navItem.href}" in module "${manifest.id}" must stay within baseRoute "${manifest.baseRoute}".`,
        );
      }
    }

    validatedModules.push(manifest);
  }

  const byId = new Map(validatedModules.map((mod) => [mod.id, mod]));

  return {
    modules: Object.freeze([...validatedModules]),
    listModules: () => validatedModules,
    listInternalModules: () => validatedModules.filter((mod) => mod.distribution === "internal"),
    listCommercialModules: () =>
      validatedModules.filter((mod) => mod.distribution === "commercial"),
    getModule: (moduleId: string) => byId.get(moduleId),
    isModuleInstalled: (moduleId: string) => byId.has(moduleId),
    getBaseRoutes: () => validatedModules.map((mod) => mod.baseRoute),
  };
}

/**
 * Composes navigation contributions from registered product modules alongside
 * shared platform navigation, applying an optional access filter hook for
 * future subscription/entitlement filtering.
 */
export function composeProductNavigationItems(input: {
  modules: readonly ProductModuleManifest[];
  isModuleVisible?: (moduleManifest: ProductModuleManifest) => boolean;
}): readonly ComposedNavigationItem[] {
  const seenIds = new Set<string>();
  const seenHrefs = new Set<string>();
  const items: ComposedNavigationItem[] = [];

  for (const mod of input.modules) {
    if (mod.status === "disabled") {
      continue;
    }
    if (input.isModuleVisible && !input.isModuleVisible(mod)) {
      continue;
    }

    for (const navItem of mod.navigation) {
      if (seenIds.has(navItem.id)) {
        throw new Error(`Duplicate navigation identifier "${navItem.id}".`);
      }
      if (seenHrefs.has(navItem.href)) {
        throw new Error(`Conflicting navigation route "${navItem.href}".`);
      }
      if (!isValidAppRelativeRoute(navItem.href)) {
        throw new Error(`Invalid navigation route "${navItem.href}".`);
      }
      seenIds.add(navItem.id);
      seenHrefs.add(navItem.href);

      items.push({
        id: navItem.id,
        label: navItem.label,
        href: navItem.href,
        icon: navItem.icon,
        moduleId: mod.id,
        description: navItem.description,
      });
    }
  }

  return items;
}

export function buildNavigationGroups(input: {
  platformItems: readonly ComposedNavigationItem[];
  productItems: readonly ComposedNavigationItem[];
}): readonly ComposedNavigationGroup[] {
  const groups: ComposedNavigationGroup[] = [
    {
      id: "platform",
      label: "Platform",
      items: input.platformItems,
    },
  ];

  if (input.productItems.length > 0) {
    groups.push({
      id: "products",
      label: "Products",
      items: input.productItems,
    });
  }

  return groups;
}

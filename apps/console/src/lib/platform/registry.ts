import { commercialFixtureModuleManifest } from "@/modules/fixtures/commercial-fixture.manifest";
import { projectsModuleManifest } from "@/modules/projects/manifest";
import type { ComposedNavigationItem, ProductModuleManifest } from "./contracts";
import { composeProductNavigationItems, createProductRegistry } from "./modules";

function isCommercialFixtureEnabled(): boolean {
  if (typeof process === "undefined" || !process.env) {
    return false;
  }
  // Never activate development/test fixture modules in production deployments or strict mode.
  if (process.env.NODE_ENV === "production" || process.env.STRICT_ENV_VALIDATION === "true") {
    return false;
  }
  return process.env.ENABLE_COMMERCIAL_TEST_FIXTURE === "1";
}

function getStaticDeploymentManifests(): readonly ProductModuleManifest[] {
  if (isCommercialFixtureEnabled()) {
    return [projectsModuleManifest, commercialFixtureModuleManifest];
  }
  return [projectsModuleManifest];
}

const DEFAULT_REGISTRY = createProductRegistry([projectsModuleManifest]);

/**
 * Central static registry of product modules installed in this deployment.
 * Represents deployment capabilities only — never customer subscriptions or
 * authorization.
 */
export const PRODUCT_MODULE_REGISTRY = DEFAULT_REGISTRY;

export function getDeploymentModuleRegistry() {
  if (isCommercialFixtureEnabled()) {
    return createProductRegistry(getStaticDeploymentManifests());
  }
  return DEFAULT_REGISTRY;
}

export function listRegisteredProductModules(): readonly ProductModuleManifest[] {
  return getDeploymentModuleRegistry().listModules();
}

export function listRegisteredInternalModules(): readonly ProductModuleManifest[] {
  return getDeploymentModuleRegistry().listInternalModules();
}

export function listRegisteredCommercialModules(): readonly ProductModuleManifest[] {
  return getDeploymentModuleRegistry().listCommercialModules();
}

export function getRegisteredProductModule(moduleId: string): ProductModuleManifest | undefined {
  return getDeploymentModuleRegistry().getModule(moduleId);
}

export function isProductModuleInstalled(moduleId: string): boolean {
  return getDeploymentModuleRegistry().isModuleInstalled(moduleId);
}

export function getRegisteredProductBaseRoutes(): readonly string[] {
  return getDeploymentModuleRegistry().getBaseRoutes();
}

export function getInstalledProductNavigation(
  isModuleVisible?: (moduleManifest: ProductModuleManifest) => boolean,
): readonly ComposedNavigationItem[] {
  return composeProductNavigationItems({
    modules: getDeploymentModuleRegistry().listModules(),
    isModuleVisible,
  });
}

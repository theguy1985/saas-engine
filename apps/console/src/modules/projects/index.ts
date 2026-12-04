/**
 * Public module boundary entrypoint for the Projects product module.
 * Other product modules must NOT import from `@/modules/projects/*` or
 * `@/lib/projects/*`; product composition runs strictly through the static
 * central registry (`@/lib/platform/registry`).
 */
export { projectsModuleManifest } from "./manifest";

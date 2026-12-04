import type { ProductModuleManifest } from "@/lib/platform/contracts";

/**
 * Projects product module manifest — first reference product registered
 * in the SaaS Engine multi-product platform.
 */
export const projectsModuleManifest: ProductModuleManifest = {
  id: "projects",
  name: "Projects",
  description:
    "Organization-scoped workspace projects with metadata editing, status filtering, and owner/admin archive lifecycle controls.",
  version: "1.0.0",
  distribution: "internal",
  baseRoute: "/projects",
  icon: "folder-kanban",
  status: "active",
  requiredCapabilities: ["auth", "organizations", "active-organization", "rls-database"],
  navigation: [
    {
      id: "projects.overview",
      label: "Projects",
      href: "/projects",
      icon: "folder-kanban",
      description: "Active organization projects",
    },
  ],
  metadata: {
    owner: "platform-reference",
    tenancy: "organization_id",
  },
};

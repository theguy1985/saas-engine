import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mapProjectError } from "../projects/errors";
import {
  canArchiveProject,
  canCreateProject,
  canRestoreProject,
  canTransitionProjectStatus,
  canUpdateProjectMetadata,
  canViewProjects,
  parseProjectStatusFilter,
} from "../projects/roles";
import {
  changeProjectStatusSchema,
  createProjectSchema,
  generateProjectSlug,
  projectSlugSchema,
  updateProjectSchema,
} from "../projects/schemas";

const VALID_UUID = "11111111-1111-4111-8111-111111111111";

describe("Project Zod schemas & slug normalization", () => {
  it("normalizes project names into valid URL slugs", () => {
    expect(generateProjectSlug("Customer Portal 2.0!")).toBe("customer-portal-2-0");
    expect(generateProjectSlug("  Billing   Engine  ")).toBe("billing-engine");
    expect(generateProjectSlug("---Core___API---")).toBe("core-api");
  });

  it("validates project slugs and rejects invalid formats", () => {
    expect(projectSlugSchema.safeParse("core-api-1").success).toBe(true);
    expect(projectSlugSchema.safeParse("ab").success).toBe(true);

    for (const invalid of [
      "a",
      "Core-API",
      "-leading",
      "trailing-",
      "double--hyphen",
      "under_score",
      "has space",
      "a".repeat(64),
    ]) {
      expect(projectSlugSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("validates create, update, and status-change schemas", () => {
    const validCreate = createProjectSchema.safeParse({
      name: "  Core API  ",
      slug: "core-api",
      description: "   ",
    });
    expect(validCreate.success).toBe(true);
    if (validCreate.success) {
      expect(validCreate.data).toEqual({
        name: "Core API",
        slug: "core-api",
        description: null,
      });
    }

    expect(
      createProjectSchema.safeParse({
        name: "   ",
        slug: "core-api",
        description: "desc",
      }).success,
    ).toBe(false);

    expect(
      createProjectSchema.safeParse({
        name: "Valid",
        slug: "core-api",
        description: "x".repeat(2001),
      }).success,
    ).toBe(false);

    expect(
      updateProjectSchema.safeParse({
        projectId: VALID_UUID,
        name: "Updated Name",
        slug: "updated-name",
        description: "Detailed summary",
      }).success,
    ).toBe(true);

    expect(
      changeProjectStatusSchema.safeParse({
        projectId: VALID_UUID,
        targetStatus: "archived",
      }).success,
    ).toBe(true);

    expect(
      changeProjectStatusSchema.safeParse({
        projectId: VALID_UUID,
        targetStatus: "deleted",
      }).success,
    ).toBe(false);
  });
});

describe("Project role permissions, status transitions & filters", () => {
  it("enforces project permission matrix across owner, admin, member, and null", () => {
    for (const role of ["owner", "admin", "member"] as const) {
      expect(canViewProjects(role)).toBe(true);
      expect(canCreateProject(role)).toBe(true);
      expect(canUpdateProjectMetadata(role)).toBe(true);
    }

    expect(canViewProjects(null)).toBe(false);
    expect(canCreateProject(null)).toBe(false);
    expect(canUpdateProjectMetadata(null)).toBe(false);

    expect(canArchiveProject("owner")).toBe(true);
    expect(canArchiveProject("admin")).toBe(true);
    expect(canArchiveProject("member")).toBe(false);
    expect(canArchiveProject(null)).toBe(false);

    expect(canRestoreProject("owner")).toBe(true);
    expect(canRestoreProject("admin")).toBe(true);
    expect(canRestoreProject("member")).toBe(false);
    expect(canRestoreProject(null)).toBe(false);
  });

  it("evaluates status transitions and query status filters cleanly", () => {
    expect(canTransitionProjectStatus("owner", "active", "archived")).toBe(true);
    expect(canTransitionProjectStatus("admin", "archived", "active")).toBe(true);
    expect(canTransitionProjectStatus("owner", "active", "active")).toBe(false);
    expect(canTransitionProjectStatus("member", "active", "archived")).toBe(false);
    expect(canTransitionProjectStatus("member", "archived", "active")).toBe(false);

    expect(parseProjectStatusFilter("active")).toBe("active");
    expect(parseProjectStatusFilter("archived")).toBe("archived");
    expect(parseProjectStatusFilter("all")).toBe("all");
    expect(parseProjectStatusFilter("unknown")).toBe("all");
    expect(parseProjectStatusFilter(undefined)).toBe("all");
  });
});

describe("Project error mapping & security boundaries", () => {
  it("maps duplicate slugs, constraint checks, and trigger rejections safely", () => {
    expect(
      mapProjectError({
        code: "23505",
        message: 'duplicate key value violates unique constraint "projects_org_slug_unique"',
      }),
    ).toBe(
      "A project with this slug already exists in the active organization. Choose a different slug.",
    );

    expect(
      mapProjectError({
        code: "23514",
        message: 'new row violates check constraint "projects_description_length"',
      }),
    ).toBe("Description must be 2000 characters or fewer.");

    expect(
      mapProjectError({
        code: "42501",
        message: "Only organization owners and admins can archive or restore projects",
      }),
    ).toBe("Only organization owners and admins can archive or restore projects.");

    expect(
      mapProjectError({
        code: "42501",
        message: "permission denied for table projects",
      }),
    ).toBe("You do not have permission to perform this project action.");

    expect(mapProjectError(undefined, "Fallback error")).toBe("Fallback error");
  });

  it("keeps browser project components free of server-only imports", () => {
    const srcRoot = path.resolve(import.meta.dirname, "../..");
    const files = [
      path.join(srcRoot, "components/projects/create-project-form.tsx"),
      path.join(srcRoot, "components/projects/project-settings-form.tsx"),
      path.join(srcRoot, "components/projects/project-status-controls.tsx"),
    ];

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content).not.toContain("projects/server");
      expect(content).not.toContain("organizations/server");
      expect(content).not.toContain("auth/server");
    }
  });
});

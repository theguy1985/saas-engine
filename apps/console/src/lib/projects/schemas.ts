import { z } from "zod";
import { ORGANIZATION_SLUG_REGEX, generateOrganizationSlug } from "../organizations/schemas";

export const PROJECT_SLUG_REGEX = ORGANIZATION_SLUG_REGEX;

export const projectNameSchema = z
  .string()
  .trim()
  .min(1, "Project name is required.")
  .max(120, "Project name must be 120 characters or fewer.");

export const projectSlugSchema = z
  .string()
  .trim()
  .min(2, "Slug must be at least 2 characters.")
  .max(63, "Slug must be 63 characters or fewer.")
  .regex(
    PROJECT_SLUG_REGEX,
    "Slug must contain only lowercase letters, numbers, and single hyphens.",
  );

export const projectDescriptionSchema = z
  .string()
  .trim()
  .max(2000, "Description must be 2000 characters or fewer.")
  .transform((value) => (value.length > 0 ? value : null));

export const projectStatusSchema = z.enum(["active", "archived"]);

export const createProjectSchema = z.object({
  name: projectNameSchema,
  slug: projectSlugSchema,
  description: projectDescriptionSchema,
});

export const updateProjectSchema = z.object({
  projectId: z.string().uuid("Invalid project identifier."),
  name: projectNameSchema,
  slug: projectSlugSchema,
  description: projectDescriptionSchema,
});

export const changeProjectStatusSchema = z.object({
  projectId: z.string().uuid("Invalid project identifier."),
  targetStatus: projectStatusSchema,
});

/**
 * Generates a URL-safe slug suggestion from a project display name.
 */
export function generateProjectSlug(name: string): string {
  return generateOrganizationSlug(name);
}

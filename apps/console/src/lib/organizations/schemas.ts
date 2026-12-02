import { z } from "zod";
import { emailSchema } from "../auth/schemas";

export const ORGANIZATION_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const organizationNameSchema = z
  .string()
  .trim()
  .min(1, "Organization name is required.")
  .max(120, "Organization name must be 120 characters or fewer.");

export const organizationSlugSchema = z
  .string()
  .trim()
  .min(2, "Slug must be at least 2 characters.")
  .max(63, "Slug must be 63 characters or fewer.")
  .regex(
    ORGANIZATION_SLUG_REGEX,
    "Slug must contain only lowercase letters, numbers, and single hyphens.",
  );

export const createOrganizationSchema = z.object({
  name: organizationNameSchema,
  slug: organizationSlugSchema,
});

export const updateOrganizationSchema = z.object({
  organizationId: z.string().uuid("Invalid organization identifier."),
  name: organizationNameSchema,
  slug: organizationSlugSchema,
});

export const deleteOrganizationSchema = z
  .object({
    organizationId: z.string().uuid("Invalid organization identifier."),
    expectedSlug: organizationSlugSchema,
    confirmSlug: z.string().trim(),
  })
  .refine((data) => data.confirmSlug === data.expectedSlug, {
    path: ["confirmSlug"],
    message: "Confirmation slug does not match this organization's slug.",
  });

export const inviteRoleSchema = z.enum(["admin", "member"]);

export const inviteMemberSchema = z.object({
  organizationId: z.string().uuid("Invalid organization identifier."),
  email: emailSchema,
  role: inviteRoleSchema,
});

export const updateMemberRoleSchema = z.object({
  organizationId: z.string().uuid("Invalid organization identifier."),
  targetUserId: z.string().uuid("Invalid user identifier."),
  role: z.enum(["owner", "admin", "member"]),
});

export const removeMemberSchema = z.object({
  organizationId: z.string().uuid("Invalid organization identifier."),
  targetUserId: z.string().uuid("Invalid user identifier."),
});

export const revokeInvitationSchema = z.object({
  organizationId: z.string().uuid("Invalid organization identifier."),
  invitationId: z.string().uuid("Invalid invitation identifier."),
});

export const invitationTokenSchema = z
  .string()
  .trim()
  .min(16, "Invitation token is missing or invalid.")
  .max(256, "Invitation token is invalid.");

export const selectActiveOrganizationSchema = z.object({
  organizationId: z.string().uuid("Invalid organization identifier."),
});

/**
 * Generates a URL-safe slug suggestion from an organization display name.
 */
export function generateOrganizationSlug(name: string): string {
  const normalized = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/g, "");

  return normalized;
}

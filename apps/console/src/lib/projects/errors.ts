import type { DatabaseErrorLike } from "../organizations/errors";

/**
 * Maps PostgreSQL / PostgREST project errors to safe, user-facing messages
 * without exposing schema internals.
 */
export function mapProjectError(
  error: DatabaseErrorLike | null | undefined,
  fallback: string = "Unable to complete this project operation.",
): string {
  if (!error) {
    return fallback;
  }

  const msg = (error.message ?? "").toLowerCase();

  if (error.code === "23505") {
    if (msg.includes("slug") || msg.includes("projects_org_slug_unique")) {
      return "A project with this slug already exists in the active organization. Choose a different slug.";
    }
    return "A matching project record already exists.";
  }

  if (error.code === "23514") {
    if (msg.includes("slug")) {
      return "Slug must be 2–63 characters using lowercase letters, numbers, and single hyphens.";
    }
    if (msg.includes("description")) {
      return "Description must be 2000 characters or fewer.";
    }
    if (msg.includes("name")) {
      return "Project name must be between 1 and 120 characters.";
    }
    return "Submitted project values do not meet validation requirements.";
  }

  if (error.code === "23503") {
    return "The target organization is no longer available.";
  }

  if (msg.includes("owners and admins") || msg.includes("archive or restore")) {
    return "Only organization owners and admins can archive or restore projects.";
  }

  if (error.code === "42501") {
    return "You do not have permission to perform this project action.";
  }

  return fallback;
}

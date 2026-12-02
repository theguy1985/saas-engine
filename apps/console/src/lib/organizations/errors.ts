export interface DatabaseErrorLike {
  code?: string;
  message?: string;
}

/**
 * Maps PostgreSQL / PostgREST organization, membership, and invitation errors
 * to safe, actionable user-facing messages without leaking raw SQL details.
 */
export function mapOrganizationError(
  error: DatabaseErrorLike | null | undefined,
  fallback: string = "Unable to complete this organization operation.",
): string {
  if (!error) {
    return fallback;
  }

  const msg = (error.message ?? "").toLowerCase();

  if (error.code === "23505") {
    if (msg.includes("slug")) {
      return "An organization with this slug already exists. Choose a different slug.";
    }
    if (msg.includes("active_unique") || msg.includes("invitation")) {
      return "A pending invitation already exists for this email address.";
    }
    if (msg.includes("already a member") || msg.includes("org_user_unique")) {
      return "This user is already a member of the organization.";
    }
    return "This record already exists.";
  }

  if (error.code === "23514") {
    if (msg.includes("slug")) {
      return "Slug must be 2–63 characters using lowercase letters, numbers, and single hyphens.";
    }
    if (msg.includes("email")) {
      return "Please provide a valid email address.";
    }
    return "Submitted values do not meet validation requirements.";
  }

  if (msg.includes("last owner")) {
    return "An organization must retain at least one owner. Transfer ownership before demoting or removing the last owner.";
  }

  if (msg.includes("does not match this invitation")) {
    return "Your signed-in email address does not match this invitation.";
  }

  if (msg.includes("expired")) {
    return "This invitation has expired.";
  }

  if (msg.includes("revoked")) {
    return "This invitation has been revoked.";
  }

  if (msg.includes("already been accepted")) {
    return "This invitation has already been accepted.";
  }

  if (msg.includes("active organization") || msg.includes("do not belong")) {
    return "You do not belong to the selected organization.";
  }

  if (error.code === "42501") {
    return "You do not have permission to perform this action.";
  }

  return fallback;
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { sendOrganizationInvitationEmail } from "../email/invitations";
import { getPublicEnv } from "../env";
import { extractZodFieldErrors, readFormString, type FormActionState } from "../forms";
import { createSupabaseServerClient } from "../supabase/server";
import { mapOrganizationError } from "./errors";
import {
  createOrganizationSchema,
  deleteOrganizationSchema,
  invitationTokenSchema,
  inviteMemberSchema,
  removeMemberSchema,
  revokeInvitationSchema,
  selectActiveOrganizationSchema,
  updateMemberRoleSchema,
  updateOrganizationSchema,
} from "./schemas";
import { generateInvitationToken, hashInvitationToken } from "./tokens";

export type SelectActiveOrganizationResult =
  | {
      ok: true;
      organizationId: string;
      organizationSlug: string;
      organizationName: string;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Updates the caller's per-user active organization preference after verifying
 * current membership via RLS-enforced PostgreSQL queries.
 */
export async function selectActiveOrganizationAction(
  rawOrganizationId: string,
): Promise<SelectActiveOrganizationResult> {
  const parsed = selectActiveOrganizationSchema.safeParse({
    organizationId: rawOrganizationId,
  });
  if (!parsed.success) {
    return { ok: false, error: "Invalid organization selection." };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { ok: false, error: "Supabase is not configured." };
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) {
    return { ok: false, error: "Your session has expired. Please sign in again." };
  }

  const { data: org, error: membershipError } = await supabase
    .from("organizations")
    .select("id, name, slug, organization_memberships!inner(user_id)")
    .eq("id", parsed.data.organizationId)
    .eq("organization_memberships.user_id", user.id)
    .maybeSingle();

  if (membershipError) {
    return {
      ok: false,
      error: mapOrganizationError(membershipError, "Unable to verify organization membership."),
    };
  }

  if (!org) {
    return { ok: false, error: "You do not belong to the selected organization." };
  }

  const { data: updatedProfile, error: updateError } = await supabase
    .from("profiles")
    .update({ active_organization_id: org.id })
    .eq("id", user.id)
    .select("id")
    .maybeSingle();

  if (updateError) {
    return {
      ok: false,
      error: mapOrganizationError(updateError, "Unable to update active organization."),
    };
  }

  if (!updatedProfile) {
    return { ok: false, error: "No profile record was found for your account." };
  }

  revalidatePath("/", "layout");
  revalidatePath("/dashboard");
  revalidatePath("/organizations");

  return {
    ok: true,
    organizationId: org.id,
    organizationSlug: org.slug,
    organizationName: org.name,
  };
}

export async function createOrganizationAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = createOrganizationSchema.safeParse({
    name: readFormString(formData, "name"),
    slug: readFormString(formData, "slug"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Please review the highlighted fields.",
      fieldErrors: extractZodFieldErrors(parsed.error),
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { status: "error", message: "Supabase is not configured." };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { status: "error", message: "Your session has expired. Please sign in again." };
  }

  const { data, error } = await supabase.rpc("create_organization", {
    org_name: parsed.data.name,
    org_slug: parsed.data.slug,
  });

  if (error || !data) {
    const message = mapOrganizationError(error, "Unable to create organization.");
    return {
      status: "error",
      message,
      fieldErrors: error?.code === "23505" ? { slug: message } : undefined,
    };
  }

  // Make the newly created organization active for the creator.
  await supabase.from("profiles").update({ active_organization_id: data.id }).eq("id", user.id);

  revalidatePath("/", "layout");
  revalidatePath("/organizations");
  redirect(`/organizations/${data.slug}`);
}

export async function updateOrganizationAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const currentSlug = readFormString(formData, "currentSlug");
  const parsed = updateOrganizationSchema.safeParse({
    organizationId: readFormString(formData, "organizationId"),
    name: readFormString(formData, "name"),
    slug: readFormString(formData, "slug"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Please review the highlighted fields.",
      fieldErrors: extractZodFieldErrors(parsed.error),
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { status: "error", message: "Supabase is not configured." };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { status: "error", message: "Your session has expired. Please sign in again." };
  }

  const { data, error } = await supabase
    .from("organizations")
    .update({
      name: parsed.data.name,
      slug: parsed.data.slug,
    })
    .eq("id", parsed.data.organizationId)
    .select("slug")
    .maybeSingle();

  if (error) {
    const message = mapOrganizationError(error, "Unable to update organization.");
    return {
      status: "error",
      message,
      fieldErrors: error.code === "23505" ? { slug: message } : undefined,
    };
  }

  if (!data) {
    return {
      status: "error",
      message: "You do not have permission to update this organization.",
    };
  }

  revalidatePath("/", "layout");
  revalidatePath("/organizations");
  revalidatePath(`/organizations/${currentSlug}`);
  revalidatePath(`/organizations/${data.slug}`);

  if (currentSlug && data.slug !== currentSlug) {
    redirect(`/organizations/${data.slug}?status=updated`);
  }

  return {
    status: "success",
    message: "Organization details updated.",
  };
}

export async function deleteOrganizationAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = deleteOrganizationSchema.safeParse({
    organizationId: readFormString(formData, "organizationId"),
    expectedSlug: readFormString(formData, "expectedSlug"),
    confirmSlug: readFormString(formData, "confirmSlug"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Please confirm the organization slug to proceed.",
      fieldErrors: extractZodFieldErrors(parsed.error),
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { status: "error", message: "Supabase is not configured." };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { status: "error", message: "Your session has expired. Please sign in again." };
  }

  const { data, error } = await supabase
    .from("organizations")
    .delete()
    .eq("id", parsed.data.organizationId)
    .select("id")
    .maybeSingle();

  if (error) {
    return {
      status: "error",
      message: mapOrganizationError(error, "Unable to delete organization."),
    };
  }

  if (!data) {
    return {
      status: "error",
      message: "Only an organization owner can delete this organization.",
    };
  }

  revalidatePath("/", "layout");
  revalidatePath("/organizations");
  redirect("/organizations?status=deleted");
}

export async function inviteMemberAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const orgSlug = readFormString(formData, "organizationSlug");
  const parsed = inviteMemberSchema.safeParse({
    organizationId: readFormString(formData, "organizationId"),
    email: readFormString(formData, "email"),
    role: readFormString(formData, "role"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Please review the highlighted fields.",
      fieldErrors: extractZodFieldErrors(parsed.error),
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { status: "error", message: "Supabase is not configured." };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { status: "error", message: "Your session has expired. Please sign in again." };
  }

  const { data: org, error: orgError } = await supabase
    .from("organizations")
    .select("id, name, slug")
    .eq("id", parsed.data.organizationId)
    .maybeSingle();

  if (orgError || !org) {
    return { status: "error", message: "Organization not found or access denied." };
  }

  const { rawToken, tokenHash } = generateInvitationToken();

  const { data: createdRows, error: inviteError } = await supabase.rpc(
    "create_organization_invitation",
    {
      target_organization_id: parsed.data.organizationId,
      invitee_email: parsed.data.email,
      invitee_role: parsed.data.role,
      token_hash_input: tokenHash,
    },
  );

  if (inviteError || !createdRows || createdRows.length === 0) {
    return {
      status: "error",
      message: mapOrganizationError(inviteError, "Unable to create invitation."),
    };
  }

  const created = createdRows[0];
  if (!created) {
    return { status: "error", message: "Unable to create invitation." };
  }

  const publicEnv = getPublicEnv();
  const acceptUrl = new URL(
    `/invitations/accept?token=${encodeURIComponent(rawToken)}`,
    publicEnv.appUrl,
  ).toString();

  const delivery = await sendOrganizationInvitationEmail({
    to: created.email,
    organizationName: org.name,
    organizationSlug: org.slug,
    role: parsed.data.role,
    acceptUrl,
    expiresAt: created.expires_at,
  });

  revalidatePath(`/organizations/${orgSlug || org.slug}/members`);

  if (!delivery.delivered) {
    return {
      status: "success",
      message: `Invitation created for ${created.email}, but email delivery did not complete (${delivery.reason ?? "transport unavailable"}).`,
    };
  }

  return {
    status: "success",
    message: `Invitation sent to ${created.email} (${parsed.data.role}).`,
  };
}

export async function revokeInvitationAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const orgSlug = readFormString(formData, "organizationSlug");
  const parsed = revokeInvitationSchema.safeParse({
    organizationId: readFormString(formData, "organizationId"),
    invitationId: readFormString(formData, "invitationId"),
  });

  if (!parsed.success) {
    return { status: "error", message: "Invalid invitation revocation request." };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { status: "error", message: "Supabase is not configured." };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { status: "error", message: "Your session has expired. Please sign in again." };
  }

  const { error } = await supabase.rpc("revoke_organization_invitation", {
    target_invitation_id: parsed.data.invitationId,
  });

  if (error) {
    return {
      status: "error",
      message: mapOrganizationError(error, "Unable to revoke invitation."),
    };
  }

  if (orgSlug) {
    revalidatePath(`/organizations/${orgSlug}/members`);
  }

  return { status: "success", message: "Invitation revoked." };
}

export async function acceptInvitationAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = invitationTokenSchema.safeParse(readFormString(formData, "token"));
  if (!parsed.success) {
    return { status: "error", message: "Invitation token is missing or invalid." };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { status: "error", message: "Supabase is not configured." };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { status: "error", message: "Sign in to accept this invitation." };
  }

  const tokenHash = hashInvitationToken(parsed.data);
  const { data, error } = await supabase.rpc("accept_organization_invitation", {
    token_hash_input: tokenHash,
  });

  if (error || !data || data.length === 0) {
    return {
      status: "error",
      message: mapOrganizationError(error, "Unable to accept this invitation."),
    };
  }

  const accepted = data[0];
  if (!accepted) {
    return { status: "error", message: "Unable to accept this invitation." };
  }

  revalidatePath("/", "layout");
  revalidatePath("/organizations");
  revalidatePath(`/organizations/${accepted.organization_slug}`);
  revalidatePath(`/organizations/${accepted.organization_slug}/members`);
  redirect(`/organizations/${accepted.organization_slug}?status=joined`);
}

export async function updateMemberRoleAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const orgSlug = readFormString(formData, "organizationSlug");
  const parsed = updateMemberRoleSchema.safeParse({
    organizationId: readFormString(formData, "organizationId"),
    targetUserId: readFormString(formData, "targetUserId"),
    role: readFormString(formData, "role"),
  });

  if (!parsed.success) {
    return { status: "error", message: "Invalid role update request." };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { status: "error", message: "Supabase is not configured." };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { status: "error", message: "Your session has expired. Please sign in again." };
  }

  const { data, error } = await supabase
    .from("organization_memberships")
    .update({ role: parsed.data.role })
    .eq("organization_id", parsed.data.organizationId)
    .eq("user_id", parsed.data.targetUserId)
    .select("id")
    .maybeSingle();

  if (error) {
    return {
      status: "error",
      message: mapOrganizationError(error, "Unable to update member role."),
    };
  }

  if (!data) {
    return {
      status: "error",
      message: "You do not have permission to modify this member's role.",
    };
  }

  if (orgSlug) {
    revalidatePath(`/organizations/${orgSlug}`);
    revalidatePath(`/organizations/${orgSlug}/members`);
  }
  revalidatePath("/", "layout");
  revalidatePath("/organizations");

  return { status: "success", message: `Member role updated to ${parsed.data.role}.` };
}

export async function removeMemberAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const orgSlug = readFormString(formData, "organizationSlug");
  const parsed = removeMemberSchema.safeParse({
    organizationId: readFormString(formData, "organizationId"),
    targetUserId: readFormString(formData, "targetUserId"),
  });

  if (!parsed.success) {
    return { status: "error", message: "Invalid member removal request." };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { status: "error", message: "Supabase is not configured." };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { status: "error", message: "Your session has expired. Please sign in again." };
  }

  const { data, error } = await supabase
    .from("organization_memberships")
    .delete()
    .eq("organization_id", parsed.data.organizationId)
    .eq("user_id", parsed.data.targetUserId)
    .select("id")
    .maybeSingle();

  if (error) {
    return {
      status: "error",
      message: mapOrganizationError(error, "Unable to remove member."),
    };
  }

  if (!data) {
    return {
      status: "error",
      message: "You do not have permission to remove this member.",
    };
  }

  if (orgSlug) {
    revalidatePath(`/organizations/${orgSlug}/members`);
  }
  revalidatePath("/", "layout");
  revalidatePath("/organizations");

  return { status: "success", message: "Member removed from the organization." };
}

export async function leaveOrganizationAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const organizationId = readFormString(formData, "organizationId");
  const orgSlug = readFormString(formData, "organizationSlug");

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { status: "error", message: "Supabase is not configured." };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { status: "error", message: "Your session has expired. Please sign in again." };
  }

  const { data, error } = await supabase
    .from("organization_memberships")
    .delete()
    .eq("organization_id", organizationId)
    .eq("user_id", user.id)
    .select("id")
    .maybeSingle();

  if (error) {
    return {
      status: "error",
      message: mapOrganizationError(error, "Unable to leave organization."),
    };
  }

  if (!data) {
    return { status: "error", message: "Membership not found." };
  }

  revalidatePath("/", "layout");
  revalidatePath("/organizations");
  if (orgSlug) {
    revalidatePath(`/organizations/${orgSlug}`);
  }
  redirect("/organizations?status=left");
}

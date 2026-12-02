"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { extractZodFieldErrors, readFormString, type FormActionState } from "../forms";
import type { OrganizationRole } from "../organizations/roles";
import { resolveActiveOrganizationForClient } from "../organizations/server";
import { createSupabaseServerClient } from "../supabase/server";
import { mapProjectError } from "./errors";
import { canTransitionProjectStatus, canUpdateProjectMetadata, type ProjectStatus } from "./roles";
import { changeProjectStatusSchema, createProjectSchema, updateProjectSchema } from "./schemas";

interface AuthorizedProjectContext {
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>;
  project: {
    id: string;
    organizationId: string;
    slug: string;
    status: ProjectStatus;
  };
  role: OrganizationRole;
}

type AuthorizeProjectResult =
  { ok: true; context: AuthorizedProjectContext } | { ok: false; message: string };

/**
 * Authenticates via `supabase.auth.getUser()`, fetches the target project through
 * RLS, and independently verifies membership role on that project's organization.
 */
async function authorizeProjectMutation(projectId: string): Promise<AuthorizeProjectResult> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { ok: false, message: "Supabase is not configured." };
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) {
    return { ok: false, message: "Your session has expired. Please sign in again." };
  }

  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select("id, organization_id, slug, status")
    .eq("id", projectId)
    .maybeSingle();

  if (projectError) {
    return {
      ok: false,
      message: mapProjectError(projectError, "Unable to verify project access."),
    };
  }

  if (!project) {
    return { ok: false, message: "Project not found or you do not have access to it." };
  }

  const { data: membership, error: membershipError } = await supabase
    .from("organization_memberships")
    .select("role")
    .eq("organization_id", project.organization_id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (membershipError || !membership) {
    return { ok: false, message: "You do not have permission to modify this project." };
  }

  return {
    ok: true,
    context: {
      supabase,
      project: {
        id: project.id,
        organizationId: project.organization_id,
        slug: project.slug,
        status: project.status,
      },
      role: membership.role,
    },
  };
}

export async function createProjectAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = createProjectSchema.safeParse({
    name: readFormString(formData, "name"),
    slug: readFormString(formData, "slug"),
    description: readFormString(formData, "description"),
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
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user || !user.email) {
    return { status: "error", message: "Your session has expired. Please sign in again." };
  }

  const orgContext = await resolveActiveOrganizationForClient(supabase, {
    id: user.id,
    email: user.email,
    emailConfirmedAt: user.email_confirmed_at ?? null,
  });

  if (orgContext.status !== "resolved") {
    return {
      status: "error",
      message: "Select or create an active organization before creating a project.",
    };
  }

  const { data, error } = await supabase
    .from("projects")
    .insert({
      organization_id: orgContext.activeOrganization.id,
      name: parsed.data.name,
      slug: parsed.data.slug,
      description: parsed.data.description,
      created_by: user.id,
    })
    .select("slug")
    .single();

  if (error || !data) {
    const mapped = mapProjectError(error, "Unable to create project.");
    return {
      status: "error",
      message: mapped,
      fieldErrors: error?.code === "23505" ? { slug: mapped } : undefined,
    };
  }

  revalidatePath("/projects");
  revalidatePath("/dashboard");
  redirect(`/projects/${data.slug}?status=created`);
}

export async function updateProjectAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = updateProjectSchema.safeParse({
    projectId: readFormString(formData, "projectId"),
    name: readFormString(formData, "name"),
    slug: readFormString(formData, "slug"),
    description: readFormString(formData, "description"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Please review the highlighted fields.",
      fieldErrors: extractZodFieldErrors(parsed.error),
    };
  }

  const auth = await authorizeProjectMutation(parsed.data.projectId);
  if (!auth.ok) {
    return { status: "error", message: auth.message };
  }

  const { supabase, project, role } = auth.context;
  if (!canUpdateProjectMetadata(role)) {
    return { status: "error", message: "You do not have permission to update this project." };
  }

  const { data: updated, error } = await supabase
    .from("projects")
    .update({
      name: parsed.data.name,
      slug: parsed.data.slug,
      description: parsed.data.description,
    })
    .eq("id", project.id)
    .select("slug")
    .maybeSingle();

  if (error || !updated) {
    const mapped = mapProjectError(error, "Unable to update project.");
    return {
      status: "error",
      message: mapped,
      fieldErrors: error?.code === "23505" ? { slug: mapped } : undefined,
    };
  }

  revalidatePath("/projects");
  revalidatePath(`/projects/${project.slug}`);
  revalidatePath(`/projects/${updated.slug}`);

  if (updated.slug !== project.slug) {
    redirect(`/projects/${updated.slug}?status=updated`);
  }

  return { status: "success", message: "Project details updated." };
}

export async function changeProjectStatusAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = changeProjectStatusSchema.safeParse({
    projectId: readFormString(formData, "projectId"),
    targetStatus: readFormString(formData, "targetStatus"),
  });

  if (!parsed.success) {
    return { status: "error", message: "Invalid project status update request." };
  }

  const auth = await authorizeProjectMutation(parsed.data.projectId);
  if (!auth.ok) {
    return { status: "error", message: auth.message };
  }

  const { supabase, project, role } = auth.context;
  if (project.status === parsed.data.targetStatus) {
    return {
      status: "success",
      message:
        parsed.data.targetStatus === "archived"
          ? "Project is already archived."
          : "Project is already active.",
    };
  }

  if (!canTransitionProjectStatus(role, project.status, parsed.data.targetStatus)) {
    return {
      status: "error",
      message: "Only organization owners and admins can archive or restore projects.",
    };
  }

  const { error } = await supabase
    .from("projects")
    .update({ status: parsed.data.targetStatus })
    .eq("id", project.id)
    .select("id")
    .maybeSingle();

  if (error) {
    return {
      status: "error",
      message: mapProjectError(error, "Unable to update project status."),
    };
  }

  revalidatePath("/projects");
  revalidatePath(`/projects/${project.slug}`);

  return {
    status: "success",
    message:
      parsed.data.targetStatus === "archived"
        ? "Project archived."
        : "Project restored to active status.",
  };
}

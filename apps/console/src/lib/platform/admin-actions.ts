"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { extractZodFieldErrors, readFormString, type FormActionState } from "../forms";
import {
  grantPlatformAdminSchema,
  managePlatformAdminSchema,
  mapPlatformAdminError,
  savePlatformProductSchema,
  setOrganizationProductAccessSchema,
} from "./admin-permissions";
import {
  authorizePlatformAdminAction,
  bootstrapCurrentPlatformAdmin,
  recordDeniedPlatformAdminAttempt,
} from "./admin.server";
import { getDeploymentModuleRegistry } from "./registry";

export async function bootstrapPlatformAdminAction(
  _prevState: FormActionState,
  _formData: FormData,
): Promise<FormActionState> {
  const result = await bootstrapCurrentPlatformAdmin();
  if (!result.ok) {
    return { status: "error", message: result.error };
  }

  revalidatePath("/", "layout");
  revalidatePath("/platform-admin");
  redirect("/platform-admin?status=bootstrapped");
}

export async function savePlatformProductAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = savePlatformProductSchema.safeParse({
    moduleId: readFormString(formData, "moduleId"),
    name: readFormString(formData, "name"),
    description: readFormString(formData, "description"),
    targetStatus: readFormString(formData, "targetStatus"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Please review the highlighted fields.",
      fieldErrors: extractZodFieldErrors(parsed.error),
    };
  }

  const auth = await authorizePlatformAdminAction("super_admin", {
    action: `catalog.${parsed.data.targetStatus}`,
    targetType: "platform_product",
    targetId: parsed.data.moduleId,
  });
  if (!auth.ok) {
    return { status: "error", message: auth.error };
  }

  const registry = getDeploymentModuleRegistry();
  const registeredModule = registry.getModule(parsed.data.moduleId);
  if (!registeredModule) {
    await recordDeniedPlatformAdminAttempt({
      actorUserId: auth.user.id,
      action: "catalog.save_denied",
      targetType: "platform_product",
      targetId: parsed.data.moduleId,
      reason: "module_not_installed",
    });
    return {
      status: "error",
      message: "Cannot register or publish a product for a module that is not installed.",
    };
  }

  if (registeredModule.distribution === "internal") {
    await recordDeniedPlatformAdminAttempt({
      actorUserId: auth.user.id,
      action: "catalog.save_denied",
      targetType: "platform_product",
      targetId: parsed.data.moduleId,
      reason: "internal_module_rejected",
    });
    return {
      status: "error",
      message: "Internal platform modules cannot be published in the commercial product catalog.",
    };
  }

  if (registeredModule.status === "disabled") {
    return {
      status: "error",
      message: "Disabled modules cannot be published to customer organizations.",
    };
  }

  const { error } = await auth.supabase.rpc("admin_save_platform_product", {
    p_module_id: parsed.data.moduleId,
    p_name: parsed.data.name,
    p_description: parsed.data.description,
    p_target_status: parsed.data.targetStatus,
  });

  if (error) {
    return {
      status: "error",
      message: mapPlatformAdminError(error, "Unable to update product catalog entry."),
    };
  }

  revalidatePath("/", "layout");
  revalidatePath("/products");
  revalidatePath("/platform-admin");
  revalidatePath("/platform-admin/catalog");
  revalidatePath(`/platform-admin/catalog/${parsed.data.moduleId}`);

  const verb =
    parsed.data.targetStatus === "published"
      ? "published"
      : parsed.data.targetStatus === "retired"
        ? "retired"
        : "saved as draft";

  return {
    status: "success",
    message: `Product "${parsed.data.name}" ${verb}.`,
  };
}

export async function setOrganizationProductAccessAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = setOrganizationProductAccessSchema.safeParse({
    organizationId: readFormString(formData, "organizationId"),
    productId: readFormString(formData, "productId"),
    targetStatus: readFormString(formData, "targetStatus"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Invalid organization product access request.",
    };
  }

  const auth = await authorizePlatformAdminAction("operator", {
    action: `org_access.${parsed.data.targetStatus}`,
    targetType: "organization_product_access",
    targetId: `${parsed.data.organizationId}:${parsed.data.productId}`,
  });
  if (!auth.ok) {
    return { status: "error", message: auth.error };
  }

  const { error } = await auth.supabase.rpc("admin_set_organization_product_access", {
    target_organization_id: parsed.data.organizationId,
    target_product_id: parsed.data.productId,
    target_status: parsed.data.targetStatus,
  });

  if (error) {
    return {
      status: "error",
      message: mapPlatformAdminError(error, "Unable to update organization product access."),
    };
  }

  revalidatePath("/", "layout");
  revalidatePath("/products");
  revalidatePath("/platform-admin");
  revalidatePath(`/platform-admin/organizations/${parsed.data.organizationId}`);

  return {
    status: "success",
    message: `Organization product access updated to ${parsed.data.targetStatus}.`,
  };
}

export async function grantPlatformAdminAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = grantPlatformAdminSchema.safeParse({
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

  const auth = await authorizePlatformAdminAction("super_admin", {
    action: "admin.grant",
    targetType: "platform_administrator",
    targetId: "email_lookup",
  });
  if (!auth.ok) {
    return { status: "error", message: auth.error };
  }

  const { error } = await auth.supabase.rpc("admin_grant_platform_administrator", {
    target_email: parsed.data.email,
    target_role: parsed.data.role,
  });

  if (error) {
    return {
      status: "error",
      message: mapPlatformAdminError(error, "Unable to grant platform administrator access."),
    };
  }

  revalidatePath("/", "layout");
  revalidatePath("/platform-admin");
  revalidatePath("/platform-admin/administrators");

  return {
    status: "success",
    message: `Granted ${parsed.data.role} access to ${parsed.data.email}.`,
  };
}

export async function managePlatformAdminAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const rawNextRole = readFormString(formData, "nextRole");
  const parsed = managePlatformAdminSchema.safeParse({
    adminId: readFormString(formData, "adminId"),
    operation: readFormString(formData, "operation"),
    nextRole: rawNextRole ? rawNextRole : undefined,
  });

  if (!parsed.success) {
    return { status: "error", message: "Invalid platform administrator update request." };
  }

  const auth = await authorizePlatformAdminAction("super_admin", {
    action: `admin.${parsed.data.operation}`,
    targetType: "platform_administrator",
    targetId: parsed.data.adminId,
  });
  if (!auth.ok) {
    return { status: "error", message: auth.error };
  }

  const { error } = await auth.supabase.rpc("admin_manage_platform_administrator", {
    target_admin_id: parsed.data.adminId,
    operation: parsed.data.operation,
    next_role: parsed.data.nextRole,
  });

  if (error) {
    return {
      status: "error",
      message: mapPlatformAdminError(error, "Unable to update platform administrator."),
    };
  }

  revalidatePath("/", "layout");
  revalidatePath("/platform-admin");
  revalidatePath("/platform-admin/administrators");

  return {
    status: "success",
    message: "Platform administrator record updated.",
  };
}

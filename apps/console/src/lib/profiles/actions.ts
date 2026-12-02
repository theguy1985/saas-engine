"use server";

import { revalidatePath } from "next/cache";
import { extractZodFieldErrors, readFormString, type FormActionState } from "../forms";
import { createSupabaseServerClient } from "../supabase/server";
import { profileUpdateSchema } from "./schemas";

/**
 * Updates only the authenticated user's permitted profile fields (`display_name`, `avatar_url`).
 * Identity (`user.id`) is always derived server-side from `auth.getUser()`, never client input.
 */
export async function updateProfileAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = profileUpdateSchema.safeParse({
    displayName: readFormString(formData, "displayName"),
    avatarUrl: readFormString(formData, "avatarUrl"),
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
    return {
      status: "error",
      message: "Supabase is not configured.",
    };
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return {
      status: "error",
      message: "Your session has expired. Please sign in again.",
    };
  }

  const { data, error } = await supabase
    .from("profiles")
    .update({
      display_name: parsed.data.displayName,
      avatar_url: parsed.data.avatarUrl,
    })
    .eq("id", user.id)
    .select("id")
    .maybeSingle();

  if (error) {
    return {
      status: "error",
      message: "Unable to update your profile right now. Please try again.",
    };
  }

  if (!data) {
    return {
      status: "error",
      message: "No profile record was found for your account.",
    };
  }

  revalidatePath("/profile");
  revalidatePath("/dashboard");

  return {
    status: "success",
    message: "Profile updated.",
  };
}

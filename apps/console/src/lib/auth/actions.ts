"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getPublicEnv } from "../env";
import { extractZodFieldErrors, readFormString, type FormActionState } from "../forms";
import { createSupabaseServerClient } from "../supabase/server";
import {
  mapForgotPasswordError,
  mapResetPasswordError,
  mapSignInError,
  mapSignUpError,
} from "./errors";
import {
  AUTH_CALLBACK_PATH,
  DEFAULT_AUTHENTICATED_REDIRECT,
  RESET_PASSWORD_PATH,
  SIGN_IN_PATH,
  sanitizeRedirectPath,
} from "./redirects";
import { forgotPasswordSchema, resetPasswordSchema, signInSchema, signUpSchema } from "./schemas";

const SUPABASE_UNCONFIGURED_MESSAGE =
  "Authentication is unavailable because Supabase environment variables are not configured.";

export async function signInAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = signInSchema.safeParse({
    email: readFormString(formData, "email"),
    password: readFormString(formData, "password"),
    next: readFormString(formData, "next"),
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
      message: SUPABASE_UNCONFIGURED_MESSAGE,
    };
  }

  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    return {
      status: "error",
      message: mapSignInError(error),
    };
  }

  const safeNext = sanitizeRedirectPath(parsed.data.next, DEFAULT_AUTHENTICATED_REDIRECT);
  revalidatePath("/", "layout");
  redirect(safeNext);
}

export async function signUpAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = signUpSchema.safeParse({
    displayName: readFormString(formData, "displayName"),
    email: readFormString(formData, "email"),
    password: readFormString(formData, "password"),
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
      message: SUPABASE_UNCONFIGURED_MESSAGE,
    };
  }

  const safeNext = sanitizeRedirectPath(
    readFormString(formData, "next"),
    DEFAULT_AUTHENTICATED_REDIRECT,
  );
  const publicEnv = getPublicEnv();
  const emailRedirectTo = new URL(
    `${AUTH_CALLBACK_PATH}?next=${encodeURIComponent(safeNext)}`,
    publicEnv.appUrl,
  ).toString();

  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      // Only cosmetic display_name is passed; roles/tenancy are strictly DB-controlled.
      data: {
        display_name: parsed.data.displayName,
      },
      emailRedirectTo,
    },
  });

  if (error) {
    return {
      status: "error",
      message: mapSignUpError(error),
    };
  }

  // Never assume a session exists immediately after sign-up (e.g., when email confirmation is enabled).
  if (data.session) {
    revalidatePath("/", "layout");
    redirect(safeNext);
  }

  return {
    status: "success",
    requiresEmailConfirmation: true,
    message: "Account created. Check your email to confirm your address before signing in.",
  };
}

export async function forgotPasswordAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = forgotPasswordSchema.safeParse({
    email: readFormString(formData, "email"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      message: "Please enter a valid email address.",
      fieldErrors: extractZodFieldErrors(parsed.error),
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      status: "error",
      message: SUPABASE_UNCONFIGURED_MESSAGE,
    };
  }

  const publicEnv = getPublicEnv();
  const redirectTo = new URL(
    `${AUTH_CALLBACK_PATH}?next=${encodeURIComponent(RESET_PASSWORD_PATH)}`,
    publicEnv.appUrl,
  ).toString();

  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo,
  });

  const rateLimitMessage = mapForgotPasswordError(error);
  if (rateLimitMessage) {
    return {
      status: "error",
      message: rateLimitMessage,
    };
  }

  return {
    status: "success",
    message: "If an account exists for that email address, a password recovery link has been sent.",
  };
}

export async function resetPasswordAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = resetPasswordSchema.safeParse({
    password: readFormString(formData, "password"),
    confirmPassword: readFormString(formData, "confirmPassword"),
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
      message: SUPABASE_UNCONFIGURED_MESSAGE,
    };
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return {
      status: "error",
      message: "Your recovery session has expired or is invalid. Please request a new reset link.",
    };
  }

  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });

  if (error) {
    return {
      status: "error",
      message: mapResetPasswordError(error),
    };
  }

  revalidatePath("/", "layout");
  redirect(`${DEFAULT_AUTHENTICATED_REDIRECT}?status=password_updated`);
}

export async function signOutAction(): Promise<void> {
  const supabase = await createSupabaseServerClient();
  if (supabase) {
    await supabase.auth.signOut();
  }

  revalidatePath("/", "layout");
  redirect(`${SIGN_IN_PATH}?status=signed_out`);
}

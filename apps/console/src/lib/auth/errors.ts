export interface AuthErrorLike {
  code?: string;
  message?: string;
  status?: number;
}

function isRateLimitError(error: AuthErrorLike): boolean {
  return (
    error.status === 429 ||
    error.code === "over_request_rate_limit" ||
    error.code === "over_email_send_rate_limit"
  );
}

/**
 * Maps Supabase sign-in errors to safe, generic user-facing messages that avoid
 * leaking whether an account exists or exposing raw backend internals.
 */
export function mapSignInError(error: AuthErrorLike | null | undefined): string {
  if (!error) {
    return "Unable to sign in right now. Please try again.";
  }

  if (isRateLimitError(error)) {
    return "Too many sign-in attempts. Please wait a moment and try again.";
  }

  if (
    error.code === "invalid_credentials" ||
    error.code === "email_not_confirmed" ||
    error.code === "user_banned"
  ) {
    return "Invalid email or password, or your email address is not confirmed yet.";
  }

  return "Unable to sign in right now. Please check your credentials and try again.";
}

/**
 * Maps Supabase sign-up errors to safe user-facing messages.
 */
export function mapSignUpError(error: AuthErrorLike | null | undefined): string {
  if (!error) {
    return "Unable to create your account right now. Please try again.";
  }

  if (isRateLimitError(error)) {
    return "Too many sign-up attempts. Please wait a moment and try again.";
  }

  if (error.code === "user_already_exists" || error.code === "email_exists") {
    return "An account with this email already exists. Try signing in or resetting your password.";
  }

  if (error.code === "weak_password") {
    return "Please choose a stronger password that meets the password requirements.";
  }

  if (error.code === "validation_failed" || error.code === "email_address_invalid") {
    return "Please enter a valid email address and password.";
  }

  return "Unable to create your account right now. Please try again.";
}

/**
 * Maps password-recovery request errors without disclosing account existence.
 */
export function mapForgotPasswordError(error: AuthErrorLike | null | undefined): string | null {
  if (!error) {
    return null;
  }

  if (isRateLimitError(error)) {
    return "Too many recovery requests. Please wait a moment before trying again.";
  }

  // Never disclose whether an email belongs to an account.
  return null;
}

/**
 * Maps password-update errors during recovery without exposing raw backend internals.
 */
export function mapResetPasswordError(error: AuthErrorLike | null | undefined): string {
  if (!error) {
    return "Unable to update your password right now. Please try again.";
  }

  if (isRateLimitError(error)) {
    return "Too many attempts. Please wait a moment and try again.";
  }

  if (error.code === "same_password") {
    return "Your new password must be different from your current password.";
  }

  if (error.code === "weak_password") {
    return "Please choose a stronger password that meets the password requirements.";
  }

  if (
    error.code === "session_not_found" ||
    error.code === "session_expired" ||
    error.status === 401 ||
    error.status === 403
  ) {
    return "Your recovery session has expired or is invalid. Please request a new reset link.";
  }

  return "Unable to update your password right now. Please request a new reset link if the issue persists.";
}

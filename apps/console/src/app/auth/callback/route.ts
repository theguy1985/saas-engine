import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import {
  AUTH_ERROR_PATH,
  DEFAULT_AUTHENTICATED_REDIRECT,
  RESET_PASSWORD_PATH,
  sanitizeRedirectPath,
} from "@/lib/auth/redirects";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const ALLOWED_EMAIL_OTP_TYPES = new Set<EmailOtpType>([
  "signup",
  "recovery",
  "email_change",
  "email",
]);

function parseEmailOtpType(value: string | null): EmailOtpType | null {
  if (!value) {
    return null;
  }
  return ALLOWED_EMAIL_OTP_TYPES.has(value as EmailOtpType) ? (value as EmailOtpType) : null;
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const otpType = parseEmailOtpType(searchParams.get("type"));
  const providerError = searchParams.get("error");

  const defaultDestination =
    otpType === "recovery" ? RESET_PASSWORD_PATH : DEFAULT_AUTHENTICATED_REDIRECT;
  const safeNext = sanitizeRedirectPath(searchParams.get("next"), defaultDestination);

  if (providerError) {
    return NextResponse.redirect(
      new URL(`${AUTH_ERROR_PATH}?reason=expired_or_invalid`, request.url),
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.redirect(new URL(`${AUTH_ERROR_PATH}?reason=unconfigured`, request.url));
  }

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(
        new URL(`${AUTH_ERROR_PATH}?reason=expired_or_invalid`, request.url),
      );
    }

    const destinationUrl = new URL(safeNext, request.url);
    if (safeNext === DEFAULT_AUTHENTICATED_REDIRECT && !destinationUrl.searchParams.has("status")) {
      destinationUrl.searchParams.set("status", "email_confirmed");
    }
    return NextResponse.redirect(destinationUrl);
  }

  if (tokenHash && otpType) {
    const { error } = await supabase.auth.verifyOtp({
      type: otpType,
      token_hash: tokenHash,
    });
    if (error) {
      return NextResponse.redirect(
        new URL(`${AUTH_ERROR_PATH}?reason=expired_or_invalid`, request.url),
      );
    }

    const destinationUrl = new URL(safeNext, request.url);
    if (
      otpType === "signup" &&
      safeNext === DEFAULT_AUTHENTICATED_REDIRECT &&
      !destinationUrl.searchParams.has("status")
    ) {
      destinationUrl.searchParams.set("status", "email_confirmed");
    }
    return NextResponse.redirect(destinationUrl);
  }

  return NextResponse.redirect(
    new URL(`${AUTH_ERROR_PATH}?reason=missing_parameters`, request.url),
  );
}

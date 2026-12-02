import { describe, expect, it } from "vitest";
import {
  mapForgotPasswordError,
  mapResetPasswordError,
  mapSignInError,
  mapSignUpError,
} from "../auth/errors";

describe("Authentication error mapping", () => {
  it("maps sign-in errors to generic messages without exposing raw internals", () => {
    const rawSecretMessage = "internal database connection error at pg-10.0.0.4";
    expect(
      mapSignInError({ code: "invalid_credentials", message: rawSecretMessage }),
    ).not.toContain(rawSecretMessage);
    expect(mapSignInError({ code: "email_not_confirmed" })).toBe(
      "Invalid email or password, or your email address is not confirmed yet.",
    );
    expect(mapSignInError({ status: 429, code: "over_request_rate_limit" })).toContain("Too many");
    expect(mapSignInError(undefined)).toContain("Unable to sign in");
  });

  it("maps sign-up existing account and validation errors safely", () => {
    expect(mapSignUpError({ code: "user_already_exists" })).toContain("already exists");
    expect(mapSignUpError({ code: "weak_password" })).toContain("stronger password");
    expect(mapSignUpError({ code: "email_address_invalid" })).toContain("valid email");
    expect(mapSignUpError({ status: 429 })).toContain("Too many");
  });

  it("never discloses account existence on forgot-password errors except rate limits", () => {
    expect(
      mapForgotPasswordError({ code: "user_not_found", message: "User not found" }),
    ).toBeNull();
    expect(mapForgotPasswordError({ code: "unexpected_failure" })).toBeNull();
    expect(mapForgotPasswordError({ status: 429 })).toContain("Too many");
  });

  it("maps password recovery update errors safely", () => {
    expect(mapResetPasswordError({ code: "same_password" })).toContain("different");
    expect(mapResetPasswordError({ code: "session_expired" })).toContain("expired");
    expect(mapResetPasswordError({ status: 401 })).toContain("expired");
    expect(mapResetPasswordError({ status: 429 })).toContain("Too many");
  });
});

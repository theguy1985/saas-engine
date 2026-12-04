import { describe, expect, it } from "vitest";
import {
  buildSignInRedirectUrl,
  DEFAULT_AUTHENTICATED_REDIRECT,
  isGuestOnlyAuthRoute,
  isProtectedRoute,
  sanitizeRedirectPath,
} from "../auth/redirects";

describe("Authentication redirect validation and route classification", () => {
  it("allows safe internal relative paths", () => {
    expect(sanitizeRedirectPath("/dashboard")).toBe("/dashboard");
    expect(sanitizeRedirectPath("/profile?tab=general#details")).toBe(
      "/profile?tab=general#details",
    );
    expect(sanitizeRedirectPath("  /status  ")).toBe("/status");
  });

  it("blocks open redirects, protocol-relative URLs, backslashes, and control characters", () => {
    const unsafeInputs = [
      null,
      undefined,
      "",
      "   ",
      "https://evil.example.com/phish",
      "http://evil.example.com",
      "//evil.example.com/steal",
      "/\\evil.example.com",
      "javascript:alert(1)",
      "/dashboard\r\nSet-Cookie: hacked=1",
      "/dashboard\t",
      "dashboard",
    ];

    for (const candidate of unsafeInputs) {
      expect(sanitizeRedirectPath(candidate)).toBe(DEFAULT_AUTHENTICATED_REDIRECT);
    }
  });

  it("prevents redirect loops back into auth callback or guest-only routes", () => {
    expect(sanitizeRedirectPath("/auth/callback")).toBe(DEFAULT_AUTHENTICATED_REDIRECT);
    expect(sanitizeRedirectPath("/auth/callback?code=123")).toBe(DEFAULT_AUTHENTICATED_REDIRECT);
    expect(sanitizeRedirectPath("/auth/sign-in")).toBe(DEFAULT_AUTHENTICATED_REDIRECT);
    expect(sanitizeRedirectPath("/auth/sign-up")).toBe(DEFAULT_AUTHENTICATED_REDIRECT);
    expect(sanitizeRedirectPath("/auth/forgot-password")).toBe(DEFAULT_AUTHENTICATED_REDIRECT);
  });

  it("builds sign-in redirect URLs only with safe return destinations", () => {
    expect(buildSignInRedirectUrl("/profile?tab=security")).toBe(
      "/auth/sign-in?next=%2Fprofile%3Ftab%3Dsecurity",
    );
    expect(buildSignInRedirectUrl("https://evil.com")).toBe("/auth/sign-in");
    expect(buildSignInRedirectUrl(undefined)).toBe("/auth/sign-in");
  });

  it("classifies protected and guest-only auth routes accurately", () => {
    expect(isProtectedRoute("/dashboard")).toBe(true);
    expect(isProtectedRoute("/dashboard/settings")).toBe(true);
    expect(isProtectedRoute("/profile")).toBe(true);
    expect(isProtectedRoute("/organizations")).toBe(true);
    expect(isProtectedRoute("/products")).toBe(true);
    expect(isProtectedRoute("/projects")).toBe(true);
    expect(isProtectedRoute("/projects/core-api")).toBe(true);
    expect(isProtectedRoute("/platform-admin")).toBe(true);
    expect(isProtectedRoute("/platform-admin/bootstrap")).toBe(true);
    expect(isProtectedRoute("/platform-admin/catalog")).toBe(true);
    expect(isProtectedRoute("/platform-admin/audit")).toBe(true);
    expect(isProtectedRoute("/")).toBe(false);
    expect(isProtectedRoute("/status")).toBe(false);
    expect(isProtectedRoute("/auth/sign-in")).toBe(false);

    expect(isGuestOnlyAuthRoute("/auth/sign-in")).toBe(true);
    expect(isGuestOnlyAuthRoute("/auth/sign-up")).toBe(true);
    expect(isGuestOnlyAuthRoute("/auth/forgot-password")).toBe(true);
    expect(isGuestOnlyAuthRoute("/auth/reset-password")).toBe(false);
    expect(isGuestOnlyAuthRoute("/auth/callback")).toBe(false);
  });
});

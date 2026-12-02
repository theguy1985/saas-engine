import { describe, expect, it } from "vitest";
import {
  forgotPasswordSchema,
  newPasswordSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
} from "../auth/schemas";

describe("Authentication Zod schemas", () => {
  it("normalizes email addresses and rejects invalid emails", () => {
    const valid = forgotPasswordSchema.safeParse({ email: "  Alice.Example@Company.COM " });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.email).toBe("alice.example@company.com");
    }

    expect(forgotPasswordSchema.safeParse({ email: "" }).success).toBe(false);
    expect(forgotPasswordSchema.safeParse({ email: "not-an-email" }).success).toBe(false);
    expect(
      forgotPasswordSchema.safeParse({ email: `${"a".repeat(250)}@example.com` }).success,
    ).toBe(false);
  });

  it("enforces password complexity for new and reset passwords", () => {
    expect(newPasswordSchema.safeParse("StrongPass1").success).toBe(true);
    expect(newPasswordSchema.safeParse("Short1A").success).toBe(false);
    expect(newPasswordSchema.safeParse("nouppercase1").success).toBe(false);
    expect(newPasswordSchema.safeParse("NOLOWERCASE1").success).toBe(false);
    expect(newPasswordSchema.safeParse("NoNumbersHere").success).toBe(false);
    expect(newPasswordSchema.safeParse("A1a".repeat(50)).success).toBe(false);
  });

  it("validates sign-up payloads with displayName, email, and password", () => {
    const valid = signUpSchema.safeParse({
      displayName: "  Jane Doe  ",
      email: "jane@example.com",
      password: "Password123",
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.displayName).toBe("Jane Doe");
    }

    const blankName = signUpSchema.safeParse({
      displayName: "   ",
      email: "jane@example.com",
      password: "Password123",
    });
    expect(blankName.success).toBe(false);
  });

  it("validates sign-in payloads without enforcing new-password complexity on legacy passwords", () => {
    expect(
      signInSchema.safeParse({
        email: "jane@example.com",
        password: "legacy",
        next: "/dashboard",
      }).success,
    ).toBe(true);

    expect(
      signInSchema.safeParse({
        email: "jane@example.com",
        password: "",
      }).success,
    ).toBe(false);
  });

  it("requires matching password confirmation on password reset", () => {
    expect(
      resetPasswordSchema.safeParse({
        password: "NewPassword1",
        confirmPassword: "NewPassword1",
      }).success,
    ).toBe(true);

    const mismatch = resetPasswordSchema.safeParse({
      password: "NewPassword1",
      confirmPassword: "DifferentPassword1",
    });
    expect(mismatch.success).toBe(false);
    if (!mismatch.success) {
      expect(mismatch.error.issues[0]?.path).toEqual(["confirmPassword"]);
    }
  });
});

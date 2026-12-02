import crypto from "node:crypto";
import { expect, test } from "@playwright/test";

test.describe("Authentication & Profile Flows", () => {
  test("redirects unauthenticated visitors from protected routes and sanitizes next parameters", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (error) => {
      pageErrors.push(error.message);
    });

    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fdashboard$/);
    await expect(page.getByRole("heading", { name: "Sign in", level: 1 })).toBeVisible();

    await page.goto("/profile");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fprofile$/);

    // Open-redirect parameters must be sanitized to /dashboard.
    await page.goto("/auth/sign-in?next=https://evil.example.com", { waitUntil: "networkidle" });
    const nextValue = await page.locator('input[name="next"]').inputValue();
    expect(nextValue).toBe("/dashboard");

    // Password visibility toggle works accessibly.
    const passwordInput = page.getByLabel("Password", { exact: true });
    await expect(passwordInput).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Show password" }).click();
    await expect(passwordInput).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(passwordInput).toHaveAttribute("type", "password");

    // Invalid callback redirects safely to /auth/error.
    await page.goto("/auth/callback?code=invalid-code&next=//evil.example.com");
    await expect(page).toHaveURL(/\/auth\/error\?reason=/);
    await expect(
      page.getByRole("heading", { name: "Verification failed", level: 1 }),
    ).toBeVisible();

    // Forgot-password and reset-password pages render cleanly.
    await page.goto("/auth/forgot-password");
    await expect(page.getByRole("heading", { name: "Forgot password", level: 1 })).toBeVisible();

    await page.goto("/auth/reset-password");
    await expect(page.getByRole("heading", { name: "Reset password", level: 1 })).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("completes full browser sign-up, profile update, sign-out, and sign-in flow when Supabase is ready", async ({
    page,
  }) => {
    const readinessRes = await page.request.get("/api/health/ready");
    const readiness = (await readinessRes.json()) as {
      checks?: { supabase_auth?: string };
    };

    test.skip(
      readiness.checks?.supabase_auth !== "ok",
      "Local Supabase Auth is not running/configured for live browser auth E2E.",
    );

    const suffix = crypto.randomUUID().slice(0, 8);
    const email = `e2e-user-${suffix}@example.com`;
    const password = "E2ePassword123";

    await page.goto("/auth/sign-up");
    await page.getByLabel("Display name").fill("E2E User");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: /Welcome, E2E User/ })).toBeVisible();

    // Reload to confirm SSR session cookie persistence.
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard$/);

    // Navigate to profile and update permitted fields.
    await page.getByRole("link", { name: "Manage Profile" }).click();
    await expect(page).toHaveURL(/\/profile$/);
    await page.getByLabel("Display name").fill("E2E Updated");
    await page.getByLabel("Avatar URL").fill("https://example.com/e2e-avatar.png");
    await page.getByRole("button", { name: "Save profile" }).click();

    await expect(page.getByText("Profile updated.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Display name")).toHaveValue("E2E Updated");
    await expect(page.getByLabel("Avatar URL")).toHaveValue("https://example.com/e2e-avatar.png");

    // Sign out and confirm protected route redirects back to sign-in.
    await page.getByRole("button", { name: "Sign out" }).first().click();
    await expect(page).toHaveURL(/\/auth\/sign-in\?status=signed_out$/);
    await expect(page.getByText("You have been signed out securely.")).toBeVisible();

    await page.goto("/profile");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fprofile$/);

    // Sign back in and confirm redirect returns to /profile.
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL(/\/profile$/);
    await expect(page.getByLabel("Display name")).toHaveValue("E2E Updated");
  });
});

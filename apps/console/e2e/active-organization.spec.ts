import crypto from "node:crypto";
import { expect, test } from "@playwright/test";

test.describe("Active Organization Context & Switching", () => {
  test("supports switching active organizations, persisting across reloads and sessions, and falling back when an active org is deleted", async ({
    browser,
    page,
  }) => {
    const readinessRes = await page.request.get("/api/health/ready");
    const readiness = (await readinessRes.json()) as {
      checks?: { supabase_auth?: string };
    };

    test.skip(
      readiness.checks?.supabase_auth !== "ok",
      "Local Supabase Auth is not running/configured for live active-organization E2E.",
    );

    const suffix = crypto.randomUUID().slice(0, 8);
    const email = `e2e-switcher-${suffix}@example.com`;
    const password = "SwitcherPassword123";
    const orgOneName = `Alpha Org ${suffix}`;
    const orgOneSlug = `alpha-org-${suffix}`;
    const orgTwoName = `Beta Org ${suffix}`;
    const orgTwoSlug = `beta-org-${suffix}`;

    // 1. New user with no memberships sees an explicit empty active-organization state.
    await page.goto("/auth/sign-up");
    await page.getByLabel("Display name").fill("Switcher User");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await expect(page.getByTestId("organization-switcher-empty")).toBeVisible();
    await expect(page.getByTestId("dashboard-active-organization")).toContainText(
      "You do not belong to an organization yet.",
    );

    // 2. Create first organization -> becomes the active organization automatically.
    await page
      .getByTestId("dashboard-active-organization")
      .getByRole("link", { name: "Create organization" })
      .click();
    await expect(page).toHaveURL(/\/organizations\/new$/);
    await page.getByLabel("Organization name").fill(orgOneName);
    await expect(page.getByLabel("Organization slug")).toHaveValue(orgOneSlug);
    await page.getByRole("button", { name: "Create organization" }).click();
    await expect(page).toHaveURL(new RegExp(`/organizations/${orgOneSlug}$`));

    const switcher = page.getByTestId("organization-switcher");
    await expect(switcher).toBeVisible();
    await expect(page.getByTestId("active-organization-slug")).toHaveText(`/${orgOneSlug}`);

    // 3. Create second organization -> becomes active organization.
    await page.goto("/organizations/new");
    await page.getByLabel("Organization name").fill(orgTwoName);
    await expect(page.getByLabel("Organization slug")).toHaveValue(orgTwoSlug);
    await page.getByRole("button", { name: "Create organization" }).click();
    await expect(page).toHaveURL(new RegExp(`/organizations/${orgTwoSlug}$`));
    await expect(page.getByTestId("active-organization-slug")).toHaveText(`/${orgTwoSlug}`);

    // 4. Switch active organization back to Alpha Org via the switcher.
    const select = switcher.getByLabel("Active organization");
    const alphaOptionValue = await select
      .locator("option", { hasText: orgOneName })
      .getAttribute("value");
    expect(alphaOptionValue).toBeTruthy();

    await select.selectOption(alphaOptionValue!);
    await expect(page.getByTestId("active-organization-slug")).toHaveText(`/${orgOneSlug}`);

    // Navigate to dashboard and verify Alpha Org is displayed.
    await page.getByRole("link", { name: "Dashboard" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByTestId("dashboard-active-org-name")).toHaveText(orgOneName);
    await expect(page.getByTestId("dashboard-active-org-slug")).toHaveText(`/${orgOneSlug}`);

    // Explicit route /organizations/[slug] remains URL-driven without breaking active org context.
    await page.goto(`/organizations/${orgTwoSlug}`);
    await expect(page.getByRole("heading", { name: orgTwoName, level: 1 })).toBeVisible();
    await expect(page.getByTestId("active-organization-slug")).toHaveText(`/${orgOneSlug}`);

    // 5. Reload and verify persistence across reloads.
    await page.reload();
    await expect(page.getByTestId("active-organization-slug")).toHaveText(`/${orgOneSlug}`);

    // 6. Sign in from a fresh browser context and verify persistence across sessions.
    const freshContext = await browser.newContext();
    const freshPage = await freshContext.newPage();
    try {
      await freshPage.goto("/auth/sign-in");
      await freshPage.getByLabel("Email address").fill(email);
      await freshPage.getByLabel("Password", { exact: true }).fill(password);
      await freshPage.getByRole("button", { name: "Sign in" }).click();
      await expect(freshPage).toHaveURL(/\/dashboard$/);
      await expect(freshPage.getByTestId("dashboard-active-org-name")).toHaveText(orgOneName);
      await expect(freshPage.getByTestId("active-organization-slug")).toHaveText(`/${orgOneSlug}`);
    } finally {
      await freshContext.close();
    }

    // 7. Deleting the active organization triggers clean fallback to the remaining membership (Beta Org).
    await page.goto(`/organizations/${orgOneSlug}`);
    await page.getByRole("button", { name: "Delete organization" }).click();
    await page.getByLabel("Confirm organization slug").fill(orgOneSlug);
    await page.getByRole("button", { name: "Confirm delete organization" }).click();
    await expect(page).toHaveURL(/\/organizations\?status=deleted$/);
    await expect(page.getByTestId("active-organization-slug")).toHaveText(`/${orgTwoSlug}`);
  });
});

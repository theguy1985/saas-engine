import { expect, test } from "@playwright/test";

test.describe("SaaS Engine Console", () => {
  test("renders the overview dashboard with platform status and zero console errors", async ({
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

    await page.goto("/");

    await expect(page.getByRole("heading", { name: "SaaS Engine", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Platform Status", level: 2 })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Development Environment", level: 2 }),
    ).toBeVisible();

    await expect(page.getByRole("heading", { name: "Console Runtime", level: 3 })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Environment Validation", level: 3 }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Supabase Auth API", level: 3 })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "PostgreSQL Database", level: 3 }),
    ).toBeVisible();

    await page.getByRole("link", { name: "Platform Status" }).first().click();
    await expect(page).toHaveURL(/\/status$/);
    await expect(page.getByRole("heading", { name: "Platform Status", level: 1 })).toBeVisible();
    await expect(page.getByRole("table")).toBeVisible();

    const livenessResponse = await page.request.get("/api/health");
    expect(livenessResponse.status()).toBe(200);
    const livenessJson = (await livenessResponse.json()) as Record<string, unknown>;
    expect(livenessJson).toEqual({
      status: "ok",
      service: "saas-engine-console",
    });

    const readinessResponse = await page.request.get("/api/health/ready");
    expect(readinessResponse.status()).toBe(200);
    const readinessJson = (await readinessResponse.json()) as {
      status: string;
      checks: Record<string, string>;
    };
    expect(Object.keys(readinessJson)).toEqual(["status", "checks"]);
    if (readinessJson.status === "ready") {
      expect(readinessJson.checks).toEqual({
        configuration: "ok",
        supabase_auth: "ok",
        database: "ok",
      });
    } else {
      expect(readinessJson.status).toBe("degraded");
      expect(readinessJson.checks).toEqual({
        configuration: "ok",
        supabase_auth: "not_configured",
        database: "not_configured",
      });
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("supports responsive navigation on mobile viewports", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");

    const menuButton = page.getByRole("button", { name: "Open navigation menu" });
    await expect(menuButton).toBeVisible();
    await menuButton.click();

    await expect(page.getByRole("link", { name: "Platform Status" }).first()).toBeVisible();
  });
});

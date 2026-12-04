import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

const ENV_LOCAL_PATH = path.resolve(__dirname, "../.env.local");
if (fs.existsSync(ENV_LOCAL_PATH)) {
  process.loadEnvFile(ENV_LOCAL_PATH);
}

test.describe("Milestone 03.4 — Platform Administration & Product Operations", () => {
  test("protects all platform-admin routes from unauthenticated visitors", async ({ page }) => {
    const adminRoutes = [
      "/platform-admin",
      "/platform-admin/diagnostics",
      "/platform-admin/bootstrap",
      "/platform-admin/catalog",
      "/platform-admin/organizations",
      "/platform-admin/administrators",
      "/platform-admin/audit",
    ];

    for (const route of adminRoutes) {
      await page.goto(route);
      await expect(page).toHaveURL(
        new RegExp(`/auth/sign-in\\?next=${encodeURIComponent(route)}$`),
      );
    }
  });

  test("denies platform-admin routes and bootstrap to customer org owners", async ({ page }) => {
    const readinessRes = await page.request.get("/api/health/ready");
    const readiness = (await readinessRes.json()) as {
      checks?: { supabase_auth?: string; database?: string };
    };
    const databaseUrl = process.env.DATABASE_URL;

    test.skip(
      readiness.checks?.supabase_auth !== "ok" ||
        readiness.checks?.database !== "ok" ||
        !databaseUrl,
      "Local Supabase stack and DATABASE_URL are required for customer denial E2E.",
    );

    const sql = postgres(databaseUrl!, { max: 2 });
    const suffix = crypto.randomUUID().slice(0, 8);
    const email = `customer-denied-${suffix}@example.com`;
    const password = "CustomerDeniedPassword123";

    try {
      await page.goto("/auth/sign-up");
      await page.getByLabel("Display name").fill("Customer Owner");
      await page.getByLabel("Email address").fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Create account" }).click();
      await expect(page).toHaveURL(/\/dashboard$/);

      await page.goto("/organizations/new");
      await page.getByLabel("Organization name").fill(`Customer Denied Org ${suffix}`);
      await page.getByRole("button", { name: "Create organization" }).click();

      await expect(page.getByTestId("nav-group-platform-admin")).toHaveCount(0);

      await page.goto("/platform-admin");
      await expect(page.getByTestId("platform-admin-denied")).toBeVisible();

      await page.goto("/platform-admin/diagnostics");
      await expect(page.getByTestId("platform-admin-denied")).toBeVisible();

      await page.goto("/platform-admin/bootstrap");
      await expect(page.getByTestId("platform-admin-denied")).toBeVisible();
    } finally {
      await sql`
        DELETE FROM public.organizations
        WHERE created_by IN (SELECT id FROM auth.users WHERE lower(email) = lower(${email}))
      `;
      await sql`DELETE FROM auth.users WHERE lower(email) = lower(${email})`;
      await sql.end();
    }
  });

  test("executes full allowlist bootstrap, catalog publishing, tenant access controls, operator separation, revocation, and audit trail", async ({
    browser,
    request,
  }) => {
    test.slow();
    const readinessRes = await request.get("/api/health/ready");
    const readiness = (await readinessRes.json()) as {
      checks?: { supabase_auth?: string; database?: string };
    };
    const databaseUrl = process.env.DATABASE_URL;
    const allowlistedEmail = process.env.E2E_PLATFORM_ADMIN_EMAIL?.trim().toLowerCase() ?? "";

    test.skip(
      readiness.checks?.supabase_auth !== "ok" ||
        readiness.checks?.database !== "ok" ||
        !databaseUrl ||
        process.env.ENABLE_COMMERCIAL_TEST_FIXTURE !== "1" ||
        allowlistedEmail.length === 0,
      "Local Supabase stack, DATABASE_URL, ENABLE_COMMERCIAL_TEST_FIXTURE=1, and E2E_PLATFORM_ADMIN_EMAIL are required.",
    );

    const sql = postgres(databaseUrl!, { max: 4 });
    const suffix = crypto.randomUUID().slice(0, 8);
    const password = "PlatformAdminE2ePassword123";
    const operatorEmail = `e2e-operator-${suffix}@example.com`;
    const customerEmail = `e2e-customer-${suffix}@example.com`;
    const customerOrgName = `E2E Admin Tenant ${suffix}`;
    const customerOrgSlug = `e2e-admin-tenant-${suffix}`;

    const adminContext = await browser.newContext();
    const customerContext = await browser.newContext();
    const operatorContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    const customerPage = await customerContext.newPage();
    const operatorPage = await operatorContext.newPage();

    try {
      // Ensure clean starting state for synthetic allowlisted E2E email & fixture module.
      await sql`
        ALTER TABLE public.platform_admin_audit_events
        DISABLE TRIGGER platform_admin_audit_events_immutable
      `;
      await sql`
        DELETE FROM public.platform_admin_audit_events
        WHERE actor_user_id IN (SELECT id FROM auth.users WHERE lower(email) IN (${allowlistedEmail}, ${operatorEmail}, ${customerEmail}))
      `;
      await sql`
        ALTER TABLE public.platform_admin_audit_events
        ENABLE TRIGGER platform_admin_audit_events_immutable
      `;
      await sql`
        ALTER TABLE public.platform_administrators
        DISABLE TRIGGER platform_administrators_guard_changes
      `;
      await sql`
        DELETE FROM public.platform_administrators
        WHERE user_id IN (SELECT id FROM auth.users WHERE lower(email) IN (${allowlistedEmail}, ${operatorEmail}, ${customerEmail}))
      `;
      await sql`
        ALTER TABLE public.platform_administrators
        ENABLE TRIGGER platform_administrators_guard_changes
      `;
      await sql`
        DELETE FROM public.organizations
        WHERE created_by IN (SELECT id FROM auth.users WHERE lower(email) IN (${allowlistedEmail}, ${operatorEmail}, ${customerEmail}))
      `;
      await sql`DELETE FROM auth.users WHERE lower(email) IN (${allowlistedEmail}, ${operatorEmail}, ${customerEmail})`;
      await sql`
        DELETE FROM public.organization_product_access
        WHERE product_id IN (SELECT id FROM public.platform_products WHERE module_id = 'commercial-fixture')
      `;
      await sql`DELETE FROM public.platform_products WHERE module_id = 'commercial-fixture'`;

      // 1. Sign up primary allowlisted operator, secondary operator, and customer owner.
      await adminPage.goto("/auth/sign-up");
      await adminPage.getByLabel("Display name").fill("E2E Super Admin");
      await adminPage.getByLabel("Email address").fill(allowlistedEmail);
      await adminPage.getByLabel("Password", { exact: true }).fill(password);
      await adminPage.getByRole("button", { name: "Create account" }).click();
      await expect(adminPage).toHaveURL(/\/dashboard$/);

      await operatorPage.goto("/auth/sign-up");
      await operatorPage.getByLabel("Display name").fill("E2E Operator");
      await operatorPage.getByLabel("Email address").fill(operatorEmail);
      await operatorPage.getByLabel("Password", { exact: true }).fill(password);
      await operatorPage.getByRole("button", { name: "Create account" }).click();
      await expect(operatorPage).toHaveURL(/\/dashboard$/);

      await customerPage.goto("/auth/sign-up");
      await customerPage.getByLabel("Display name").fill("Customer Org Owner");
      await customerPage.getByLabel("Email address").fill(customerEmail);
      await customerPage.getByLabel("Password", { exact: true }).fill(password);
      await customerPage.getByRole("button", { name: "Create account" }).click();
      await expect(customerPage).toHaveURL(/\/dashboard$/);

      await sql`
        UPDATE auth.users
        SET email_confirmed_at = COALESCE(email_confirmed_at, now())
        WHERE lower(email) IN (${allowlistedEmail}, ${operatorEmail}, ${customerEmail})
      `;

      // Before bootstrap, even allowlisted user cannot enter /platform-admin (DB-backed check!).
      await adminPage.goto("/platform-admin");
      await expect(adminPage.getByTestId("platform-admin-denied")).toBeVisible();

      // 2. Allowlisted super_admin completes bootstrap and sees Platform Admin navigation + health dashboard.
      await adminPage.goto("/platform-admin/bootstrap");
      await adminPage.getByRole("button", { name: "Activate administrator access" }).click();
      await expect(adminPage).toHaveURL(/\/platform-admin(?:\?status=bootstrapped)?$/);
      await expect(adminPage.getByTestId("nav-group-platform-admin")).toBeVisible();
      await expect(adminPage.getByTestId("platform-admin-role-badge")).toHaveText("Super Admin");
      await expect(adminPage.getByTestId("platform-health-dashboard")).toBeVisible();
      await expect(adminPage.getByTestId("health-state-liveness")).toHaveText("Healthy");
      await expect(adminPage.getByTestId("health-state-database")).toHaveText("Healthy");
      const overviewContent = await adminPage.content();
      expect(overviewContent).not.toContain("postgresql://");
      expect(overviewContent).not.toContain("SUPABASE_SERVICE_ROLE_KEY");

      // Check initial Diagnostics state before publishing commercial-fixture.
      await adminPage
        .getByTestId("nav-group-platform-admin")
        .getByRole("link", { name: "Diagnostics" })
        .click();
      await expect(adminPage.getByTestId("platform-admin-diagnostics")).toBeVisible();
      await expect(adminPage.getByTestId("diagnostic-row-projects")).toBeVisible();
      await expect(adminPage.getByTestId("diagnostic-status-projects")).toHaveText("Healthy");
      await expect(
        adminPage.getByTestId("diagnostic-issue-commercial_missing_catalog"),
      ).toBeVisible();

      // 3. Publish commercial-fixture module via /platform-admin/catalog.
      await adminPage
        .getByTestId("nav-group-platform-admin")
        .getByRole("link", { name: "Catalog" })
        .click();
      await expect(adminPage).toHaveURL(/\/platform-admin\/catalog$/, { timeout: 15_000 });
      await adminPage
        .getByTestId("admin-catalog-module-commercial-fixture")
        .getByRole("link", { name: "Manage lifecycle" })
        .click();
      await expect(adminPage).toHaveURL(/\/platform-admin\/catalog\/commercial-fixture$/, {
        timeout: 15_000,
      });
      await adminPage.getByRole("button", { name: "Publish product" }).click();
      await expect(adminPage.getByText(/published/i).first()).toBeVisible();

      // Customer creates org -> Commercial Fixture not yet enabled for org, Projects stays intact.
      await customerPage.goto("/organizations/new");
      await customerPage.getByLabel("Organization name").fill(customerOrgName);
      await customerPage.getByRole("button", { name: "Create organization" }).click();
      await expect(customerPage).toHaveURL(new RegExp(`/organizations/${customerOrgSlug}$`));

      await customerPage.goto("/products");
      await expect(customerPage.getByTestId("catalog-status-commercial-fixture")).toHaveText(
        "Not Enabled",
      );
      await expect(
        customerPage
          .getByTestId("nav-group-products")
          .getByRole("link", { name: "Commercial Fixture" }),
      ).toHaveCount(0);
      await expect(
        customerPage.getByTestId("nav-group-products").getByRole("link", { name: "Projects" }),
      ).toBeVisible();

      // 4. Super admin enables Commercial Fixture for Customer Org -> customer immediately gains access.
      await adminPage.goto("/platform-admin/organizations");
      await adminPage.getByLabel("Filter organizations").fill(customerOrgSlug);
      await adminPage.getByRole("button", { name: "Search" }).click();
      await adminPage
        .locator("tr", { hasText: customerOrgSlug })
        .getByRole("link", { name: "Manage products" })
        .click();
      await expect(adminPage.getByTestId("admin-org-access-commercial-fixture")).toBeVisible();
      await adminPage
        .getByTestId("admin-org-access-commercial-fixture")
        .getByRole("button", { name: "Enable access" })
        .click();
      await expect(adminPage.getByTestId("admin-org-access-status-commercial-fixture")).toHaveText(
        "enabled",
      );

      await customerPage.reload();
      await expect(customerPage.getByTestId("catalog-status-commercial-fixture")).toHaveText(
        "Enabled",
      );
      await expect(
        customerPage
          .getByTestId("nav-group-products")
          .getByRole("link", { name: "Commercial Fixture" }),
      ).toBeVisible();
      await customerPage.goto("/commercial-fixture");
      await expect(customerPage.getByTestId("commercial-fixture-granted")).toBeVisible();

      // 5. Super admin grants operator role -> operator has scoped tenant access without admin/catalog write access.
      await adminPage
        .getByTestId("nav-group-platform-admin")
        .getByRole("link", { name: "Administrators" })
        .click();
      await adminPage.getByLabel("Verified user email").fill(operatorEmail);
      await adminPage.getByLabel("Role").selectOption("operator");
      await adminPage.getByRole("button", { name: "Grant administrator" }).click();
      await expect(adminPage.locator("tr", { hasText: operatorEmail })).toBeVisible();

      await operatorPage.goto("/platform-admin");
      await expect(operatorPage.getByTestId("platform-admin-role-badge")).toHaveText("Operator");
      await expect(operatorPage.getByTestId("platform-health-dashboard")).toBeVisible();
      await expect(
        operatorPage
          .getByTestId("nav-group-platform-admin")
          .getByRole("link", { name: "Administrators" }),
      ).toHaveCount(0);

      await operatorPage.goto("/platform-admin/diagnostics");
      await expect(operatorPage.getByTestId("platform-admin-diagnostics")).toBeVisible();
      await expect(
        operatorPage.getByTestId("diagnostic-access-counts-commercial-fixture"),
      ).toHaveText("1 / 0 / 0");

      await operatorPage.goto("/platform-admin/administrators");
      await expect(operatorPage.getByTestId("platform-admin-denied")).toBeVisible();

      // Operator suspends then revokes customer org product access.
      await operatorPage.goto("/platform-admin/organizations");
      await operatorPage.getByLabel("Filter organizations").fill(customerOrgSlug);
      await operatorPage.getByRole("button", { name: "Search" }).click();
      await operatorPage
        .locator("tr", { hasText: customerOrgSlug })
        .getByRole("link", { name: "Manage products" })
        .click();

      const fixtureCard = operatorPage.getByTestId("admin-org-access-commercial-fixture");
      await fixtureCard.getByRole("button", { name: "Suspend access" }).click();
      await fixtureCard.getByRole("button", { name: "Confirm suspend" }).click();
      await expect(
        operatorPage.getByTestId("admin-org-access-status-commercial-fixture"),
      ).toHaveText("suspended");

      await customerPage.goto("/commercial-fixture");
      await expect(customerPage.getByTestId("commercial-access-denied")).toBeVisible();
      await expect(
        customerPage.getByTestId("nav-group-products").getByRole("link", { name: "Projects" }),
      ).toBeVisible();

      await fixtureCard.getByRole("button", { name: "Revoke access" }).click();
      await fixtureCard.getByRole("button", { name: "Confirm revoke" }).click();
      await expect(
        operatorPage.getByTestId("admin-org-access-status-commercial-fixture"),
      ).toHaveText("revoked");

      // 6. Super admin revokes operator -> immediate denial on next request & bootstrap rejected.
      const operatorRow = adminPage.locator("tr", { hasText: operatorEmail });
      await operatorRow.getByRole("button", { name: "Revoke" }).click();
      await operatorRow.getByRole("button", { name: "Confirm revoke" }).click();
      await expect(operatorRow.getByText("revoked", { exact: false })).toBeVisible();

      await operatorPage.goto("/platform-admin");
      await expect(operatorPage.getByTestId("platform-admin-denied")).toBeVisible();

      await operatorPage.goto("/platform-admin/bootstrap");
      await expect(operatorPage.getByTestId("platform-admin-denied")).toBeVisible();

      // 7. Audit trail filters, pagination, and detail inspection work cleanly without exposing secrets.
      await adminPage
        .getByTestId("nav-group-platform-admin")
        .getByRole("link", { name: "Audit Trail" })
        .click();
      await expect(adminPage.getByTestId("platform-admin-audit")).toBeVisible();
      await expect(
        adminPage.locator("tbody tr", { hasText: "admin.bootstrapped" }).first(),
      ).toBeVisible();
      await expect(
        adminPage.locator("tbody tr", { hasText: "org_access.revoked" }).first(),
      ).toBeVisible();
      await expect(adminPage.getByTestId("audit-pagination")).toBeVisible();

      await adminPage.getByLabel("Action").selectOption("org_access.enabled");
      await adminPage.getByLabel("Page Size").selectOption("10");
      await adminPage.getByRole("button", { name: "Apply filters" }).click();
      await expect(adminPage).toHaveURL(/action=org_access\.enabled/);
      await expect(adminPage.getByTestId("audit-total-count")).toContainText("1 matching event");
      await adminPage.getByRole("link", { name: "View details" }).first().click();
      await expect(adminPage.getByTestId("audit-event-detail")).toBeVisible();
      await expect(adminPage.getByTestId("audit-event-detail")).toContainText("commercial-fixture");
    } finally {
      await Promise.allSettled([
        adminContext.close(),
        customerContext.close(),
        operatorContext.close(),
      ]);

      try {
        await sql`
          ALTER TABLE public.platform_admin_audit_events
          DISABLE TRIGGER platform_admin_audit_events_immutable
        `;
        await sql`
          DELETE FROM public.platform_admin_audit_events
          WHERE actor_user_id IN (
            SELECT id FROM auth.users WHERE lower(email) IN (${allowlistedEmail}, ${operatorEmail}, ${customerEmail})
          )
        `;
        await sql`
          ALTER TABLE public.platform_admin_audit_events
          ENABLE TRIGGER platform_admin_audit_events_immutable
        `;
        await sql`
          ALTER TABLE public.platform_administrators
          DISABLE TRIGGER platform_administrators_guard_changes
        `;
        await sql`
          DELETE FROM public.platform_administrators
          WHERE user_id IN (
            SELECT id FROM auth.users WHERE lower(email) IN (${allowlistedEmail}, ${operatorEmail}, ${customerEmail})
          )
        `;
        await sql`
          ALTER TABLE public.platform_administrators
          ENABLE TRIGGER platform_administrators_guard_changes
        `;
        await sql`
          DELETE FROM public.organization_product_access
          WHERE product_id IN (SELECT id FROM public.platform_products WHERE module_id = 'commercial-fixture')
        `;
        await sql`DELETE FROM public.platform_products WHERE module_id = 'commercial-fixture'`;
        await sql`
          DELETE FROM public.organizations
          WHERE slug = ${customerOrgSlug}
            OR created_by IN (
              SELECT id FROM auth.users WHERE lower(email) IN (${allowlistedEmail}, ${operatorEmail}, ${customerEmail})
            )
        `;
        await sql`DELETE FROM auth.users WHERE lower(email) IN (${allowlistedEmail}, ${operatorEmail}, ${customerEmail})`;
      } finally {
        await sql.end();
      }
    }
  });
});

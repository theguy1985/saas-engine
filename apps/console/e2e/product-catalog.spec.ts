import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

const ENV_LOCAL_PATH = path.resolve(__dirname, "../.env.local");
if (fs.existsSync(ENV_LOCAL_PATH)) {
  process.loadEnvFile(ENV_LOCAL_PATH);
}

test.describe("Milestone 03.3 — Product Catalog & Organization Product Access", () => {
  test("protects catalog and commercial product routes from unauthenticated visitors", async ({
    page,
  }) => {
    await page.goto("/products");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fproducts$/);

    if (process.env.ENABLE_COMMERCIAL_TEST_FIXTURE === "1") {
      await page.goto("/commercial-fixture");
      await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fcommercial-fixture$/);
    }
  });

  test("renders catalog availability states, hides internal/draft/retired products, and filters navigation & routes", async ({
    page,
  }) => {
    const readinessRes = await page.request.get("/api/health/ready");
    const readiness = (await readinessRes.json()) as {
      checks?: { supabase_auth?: string; database?: string };
    };

    const databaseUrl = process.env.DATABASE_URL;
    test.skip(
      readiness.checks?.supabase_auth !== "ok" ||
        readiness.checks?.database !== "ok" ||
        !databaseUrl,
      "Local Supabase stack and DATABASE_URL are required for catalog E2E.",
    );

    const sql = postgres(databaseUrl!, { max: 2 });
    const createdProductIds: string[] = [];

    const suffix = crypto.randomUUID().slice(0, 8);
    const email = `catalog-e2e-${suffix}@example.com`;
    const password = "CatalogE2ePassword123";
    const orgOneName = `Catalog One ${suffix}`;
    const orgOneSlug = `catalog-one-${suffix}`;
    const orgTwoName = `Catalog Two ${suffix}`;
    const orgTwoSlug = `catalog-two-${suffix}`;

    try {
      // Sign up and check empty catalog + no-active-org banner.
      await page.goto("/auth/sign-up");
      await page.getByLabel("Display name").fill("Catalog User");
      await page.getByLabel("Email address").fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Create account" }).click();
      await expect(page).toHaveURL(/\/dashboard$/);

      await page.getByRole("link", { name: "Product Catalog" }).click();
      await expect(page).toHaveURL(/\/products$/);
      await expect(page.getByTestId("catalog-no-organization")).toBeVisible();
      await expect(page.getByTestId("catalog-empty-state")).toBeVisible();
      // Internal Projects module stays in Products nav and is never listed as a commercial product.
      await expect(page.getByTestId("catalog-product-projects")).toHaveCount(0);
      await expect(
        page.getByTestId("nav-group-products").getByRole("link", { name: "Projects" }),
      ).toBeVisible();

      // Create Org One and Org Two.
      await page.goto("/organizations/new");
      await page.getByLabel("Organization name").fill(orgOneName);
      await page.getByRole("button", { name: "Create organization" }).click();
      await expect(page).toHaveURL(new RegExp(`/organizations/${orgOneSlug}$`));

      await page.goto("/organizations/new");
      await page.getByLabel("Organization name").fill(orgTwoName);
      await page.getByRole("button", { name: "Create organization" }).click();
      await expect(page).toHaveURL(new RegExp(`/organizations/${orgTwoSlug}$`));

      if (process.env.ENABLE_COMMERCIAL_TEST_FIXTURE === "1") {
        // Seed controlled catalog fixture rows: published fixture + draft + retired.
        await sql`DELETE FROM public.organization_product_access WHERE product_id IN (SELECT id FROM public.platform_products WHERE module_id = 'commercial-fixture')`;
        await sql`DELETE FROM public.platform_products WHERE module_id = 'commercial-fixture'`;

        const [publishedProduct] = await sql`
          INSERT INTO public.platform_products (module_id, name, description, status)
          VALUES ('commercial-fixture', 'Commercial Fixture', 'Controlled commercial verification module.', 'published')
          RETURNING id::text AS id
        `;
        const [draftProduct] = await sql`
          INSERT INTO public.platform_products (module_id, name, description, status)
          VALUES (${`draft-e2e-${suffix}`}, 'Hidden Draft', 'Must not appear', 'draft')
          RETURNING id::text AS id
        `;
        const [retiredProduct] = await sql`
          INSERT INTO public.platform_products (module_id, name, description, status)
          VALUES (${`retired-e2e-${suffix}`}, 'Hidden Retired', 'Must not appear', 'retired')
          RETURNING id::text AS id
        `;
        createdProductIds.push(publishedProduct!.id, draftProduct!.id, retiredProduct!.id);

        // With Org Two active (no access record), /products shows Not Enabled, nav hides fixture, and direct route is denied.
        await page.goto("/products");
        await expect(page.getByTestId("catalog-product-commercial-fixture")).toBeVisible();
        await expect(page.getByTestId("catalog-status-commercial-fixture")).toHaveText(
          "Not Enabled",
        );
        await expect(page.getByText("Hidden Draft")).toHaveCount(0);
        await expect(page.getByText("Hidden Retired")).toHaveCount(0);
        await expect(
          page.getByTestId("nav-group-products").getByRole("link", { name: "Commercial Fixture" }),
        ).toHaveCount(0);

        await page.goto("/commercial-fixture");
        await expect(page.getByTestId("commercial-access-denied")).toBeVisible();
        await expect(page.getByTestId("commercial-denial-reason")).toHaveText(
          "organization_access_missing",
        );

        // Grant enabled access for Org One.
        const [orgOneRow] = await sql`
          SELECT id::text AS id FROM public.organizations WHERE slug = ${orgOneSlug}
        `;
        await sql`
          INSERT INTO public.organization_product_access (organization_id, product_id, status, enabled_at)
          VALUES (${orgOneRow!.id}::uuid, ${publishedProduct!.id}::uuid, 'enabled', now())
        `;

        // Switch active organization to Org One -> Commercial Fixture becomes Enabled in catalog, nav, and direct route.
        const switcher = page
          .getByTestId("organization-switcher")
          .getByLabel("Active organization");
        const orgOneValue = await switcher
          .locator("option", { hasText: orgOneName })
          .getAttribute("value");
        await switcher.selectOption(orgOneValue!);
        await expect(page.getByTestId("active-organization-slug")).toHaveText(`/${orgOneSlug}`);

        await expect(
          page.getByTestId("nav-group-products").getByRole("link", { name: "Commercial Fixture" }),
        ).toBeVisible();

        await page.goto("/products");
        await expect(page.getByTestId("catalog-status-commercial-fixture")).toHaveText("Enabled");
        await page
          .getByTestId("catalog-product-commercial-fixture")
          .getByRole("link", { name: "Open product" })
          .click();
        await expect(page).toHaveURL(/\/commercial-fixture$/);
        await expect(page.getByTestId("commercial-fixture-granted")).toBeVisible();

        // Suspend access -> /products shows Suspended, nav hides item, direct route denied.
        await sql`
          UPDATE public.organization_product_access
          SET status = 'suspended', suspended_at = now()
          WHERE organization_id = ${orgOneRow!.id}::uuid
            AND product_id = ${publishedProduct!.id}::uuid
        `;

        await page.goto("/products");
        await expect(page.getByTestId("catalog-status-commercial-fixture")).toHaveText("Suspended");
        await expect(
          page.getByTestId("nav-group-products").getByRole("link", { name: "Commercial Fixture" }),
        ).toHaveCount(0);

        await page.goto("/commercial-fixture");
        await expect(page.getByTestId("commercial-access-denied")).toBeVisible();
        await expect(page.getByTestId("commercial-denial-reason")).toHaveText("product_suspended");
      }
    } finally {
      if (createdProductIds.length > 0) {
        await sql`
          DELETE FROM public.organization_product_access
          WHERE product_id = ANY(${createdProductIds}::uuid[])
        `;
        await sql`
          DELETE FROM public.platform_products
          WHERE id = ANY(${createdProductIds}::uuid[])
        `;
      }
      await sql`DELETE FROM public.organizations WHERE slug IN (${orgOneSlug}, ${orgTwoSlug})`;
      await sql`DELETE FROM auth.users WHERE email = ${email}`;
      await sql.end();
    }
  });
});

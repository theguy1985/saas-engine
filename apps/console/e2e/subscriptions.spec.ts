import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

const ENV_LOCAL_PATH = path.resolve(__dirname, "../.env.local");
if (fs.existsSync(ENV_LOCAL_PATH)) {
  process.loadEnvFile(ENV_LOCAL_PATH);
}

test.describe("Milestone 04.1 — Organization Subscriptions Overview", () => {
  test("protects organization subscriptions route from unauthenticated visitors", async ({
    page,
  }) => {
    await page.goto("/organizations/sample-org/subscriptions");
    await expect(page).toHaveURL(
      /\/auth\/sign-in\?next=%2Forganizations%2Fsample-org%2Fsubscriptions$/,
    );
  });

  test("renders org subscription state separately from runtime access and blocks cross-organization access", async ({
    browser,
    request,
  }) => {
    const readinessRes = await request.get("/api/health/ready");
    const readiness = (await readinessRes.json()) as {
      checks?: { supabase_auth?: string; database?: string };
    };
    const databaseUrl = process.env.DATABASE_URL;

    test.skip(
      readiness.checks?.supabase_auth !== "ok" ||
        readiness.checks?.database !== "ok" ||
        !databaseUrl ||
        process.env.ENABLE_COMMERCIAL_TEST_FIXTURE !== "1",
      "Local Supabase stack, DATABASE_URL, and ENABLE_COMMERCIAL_TEST_FIXTURE=1 are required.",
    );

    const sql = postgres(databaseUrl!, { max: 3 });
    const suffix = crypto.randomUUID().slice(0, 8);
    const emailA = `sub-e2e-a-${suffix}@example.com`;
    const emailB = `sub-e2e-b-${suffix}@example.com`;
    const password = "SubE2ePassword123";
    const orgAName = `Sub E2E Org A ${suffix}`;
    const orgASlug = `sub-e2e-org-a-${suffix}`;
    let productId: string | null = null;
    let orgAId: string | null = null;

    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      await pageA.goto("/auth/sign-up");
      await pageA.getByLabel("Display name").fill("Sub Owner A");
      await pageA.getByLabel("Email address").fill(emailA);
      await pageA.getByLabel("Password", { exact: true }).fill(password);
      await pageA.getByRole("button", { name: "Create account" }).click();
      await expect(pageA).toHaveURL(/\/dashboard$/);

      await pageA.goto("/organizations/new");
      await pageA.getByLabel("Organization name").fill(orgAName);
      await pageA.getByRole("button", { name: "Create organization" }).click();
      await expect(pageA).toHaveURL(new RegExp(`/organizations/${orgASlug}$`));

      // Navigate to Subscriptions page -> initially empty.
      await pageA.getByRole("link", { name: "Subscriptions" }).click();
      await expect(pageA).toHaveURL(new RegExp(`/organizations/${orgASlug}/subscriptions$`));
      await expect(pageA.getByTestId("subscriptions-empty-state")).toBeVisible();

      // Seed published commercial-fixture product and active subscription (without product access!).
      await sql`DELETE FROM public.organization_product_access WHERE product_id IN (SELECT id FROM public.platform_products WHERE module_id = 'commercial-fixture')`;
      await sql`
        ALTER TABLE public.organization_subscription_events
        DISABLE TRIGGER organization_subscription_events_immutable
      `;
      await sql`
        DELETE FROM public.organization_subscription_events
        WHERE subscription_id IN (
          SELECT s.id FROM public.organization_subscriptions s
          JOIN public.platform_products p ON p.id = s.product_id
          WHERE p.module_id = 'commercial-fixture'
        )
      `;
      await sql`
        ALTER TABLE public.organization_subscription_events
        ENABLE TRIGGER organization_subscription_events_immutable
      `;
      await sql`
        DELETE FROM public.organization_subscriptions
        WHERE product_id IN (SELECT id FROM public.platform_products WHERE module_id = 'commercial-fixture')
      `;
      await sql`DELETE FROM public.platform_products WHERE module_id = 'commercial-fixture'`;

      const [prodRow] = await sql`
        INSERT INTO public.platform_products (module_id, name, description, status)
        VALUES ('commercial-fixture', 'Commercial Fixture', 'Sub E2E fixture.', 'published')
        RETURNING id::text AS id
      `;
      productId = prodRow!.id;

      const [orgRow] = await sql`
        SELECT id::text AS id FROM public.organizations WHERE slug = ${orgASlug}
      `;
      orgAId = orgRow!.id;

      const [subRow] = await sql`
        SELECT id::text AS id FROM private.create_organization_subscription(
          ${orgAId}::uuid,
          ${productId}::uuid,
          'trialing'::public.subscription_status,
          NULL,
          'system'::public.subscription_actor_type
        )
      `;
      await sql`
        SELECT * FROM private.transition_organization_subscription(
          ${subRow!.id}::uuid,
          'activate',
          NULL,
          'system'::public.subscription_actor_type
        )
      `;
      await sql`
        SELECT * FROM private.transition_organization_subscription(
          ${subRow!.id}::uuid,
          'schedule_cancel',
          NULL,
          'system'::public.subscription_actor_type
        )
      `;

      // Reload Subscriptions page -> shows Active subscription with scheduled cancel request, Runtime Access: Not Enabled, and divergence notice.
      await pageA.reload();
      await expect(pageA.getByTestId("subscription-card-commercial-fixture")).toBeVisible();
      await expect(pageA.getByTestId("subscription-status-commercial-fixture")).toHaveText(
        "Active",
      );
      await expect(pageA.getByTestId("subscription-card-commercial-fixture")).toContainText(
        "Cancels at period end · Requested",
      );
      await expect(pageA.getByTestId("subscription-card-commercial-fixture")).not.toContainText(
        "Canceled ",
      );
      await expect(pageA.getByTestId("subscription-runtime-access-commercial-fixture")).toHaveText(
        "Not Enabled",
      );
      await expect(
        pageA.getByTestId("subscription-access-divergence-commercial-fixture"),
      ).toBeVisible();
      await expect(pageA.getByTestId("subscription-events-table")).toContainText(
        "subscription.cancel_scheduled",
      );

      // Verify runtime product access is NOT inferred from the active subscription.
      await pageA.goto("/commercial-fixture");
      await expect(pageA.getByTestId("commercial-access-denied")).toBeVisible();

      // Another user (Org B) cannot view Org A's subscriptions page.
      await pageB.goto("/auth/sign-up");
      await pageB.getByLabel("Display name").fill("Sub User B");
      await pageB.getByLabel("Email address").fill(emailB);
      await pageB.getByLabel("Password", { exact: true }).fill(password);
      await pageB.getByRole("button", { name: "Create account" }).click();
      await expect(pageB).toHaveURL(/\/dashboard$/);

      await pageB.goto(`/organizations/${orgASlug}/subscriptions`);
      await expect(pageB.getByRole("heading", { name: "Page not found", level: 1 })).toBeVisible();
      await expect(pageB.getByTestId("organization-subscriptions-page")).toHaveCount(0);
      await expect(pageB.getByTestId("subscription-card-commercial-fixture")).toHaveCount(0);
    } finally {
      await Promise.allSettled([ctxA.close(), ctxB.close()]);
      try {
        if (orgAId) {
          await sql`
            ALTER TABLE public.organization_subscription_events
            DISABLE TRIGGER organization_subscription_events_immutable
          `;
          await sql`
            DELETE FROM public.organization_subscription_events
            WHERE organization_id = ${orgAId}::uuid
          `;
          await sql`
            ALTER TABLE public.organization_subscription_events
            ENABLE TRIGGER organization_subscription_events_immutable
          `;
          await sql`
            DELETE FROM public.organization_subscriptions
            WHERE organization_id = ${orgAId}::uuid
          `;
          await sql`DELETE FROM public.organizations WHERE id = ${orgAId}::uuid`;
        }
        if (productId) {
          await sql`DELETE FROM public.platform_products WHERE id = ${productId}::uuid`;
        }
        await sql`DELETE FROM auth.users WHERE lower(email) IN (${emailA}, ${emailB})`;
      } finally {
        await sql.end();
      }
    }
  });
});

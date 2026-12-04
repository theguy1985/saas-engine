import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";
import { SUPPORTED_ISO_4217_CURRENCY_MINOR_UNITS } from "@/lib/subscriptions/plans";
import type { Database } from "@/types/database.types";

const ENV_LOCAL_PATH = path.resolve(import.meta.dirname, "../../.env.local");
if (fs.existsSync(ENV_LOCAL_PATH)) {
  process.loadEnvFile(ENV_LOCAL_PATH);
}

interface TestUser {
  id: string;
  email: string;
  client: SupabaseClient<Database>;
}

function createStatelessClient(url: string, publishableKey: string): SupabaseClient<Database> {
  return createClient<Database>(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

async function signUpTestUser(
  url: string,
  publishableKey: string,
  label: string,
): Promise<TestUser> {
  const client = createStatelessClient(url, publishableKey);
  const suffix = crypto.randomUUID().slice(0, 8);
  const email = `plan-db-${label}-${suffix}@example.com`;
  const password = `TestPass!${crypto.randomUUID()}`;

  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { data: { display_name: `Plan DB ${label}` } },
  });

  if (error || !data.user || !data.session) {
    throw new Error(`Failed to sign up ${label}: ${error?.message ?? "missing session"}`);
  }

  return {
    id: data.user.id,
    email,
    client,
  };
}

async function runWithAuthenticatedSession<T>(
  sql: postgres.Sql,
  userId: string,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return await sql.begin(async (tx) => {
    await tx`
      SELECT
        set_config('request.jwt.claim.sub', ${userId}, true),
        set_config('request.jwt.claim.role', 'authenticated', true)
    `;
    return await fn(tx);
  });
}

describe("Milestone 04.2 — Product Plans, Versioned Pricing, Snapshots & RLS", () => {
  let sql: postgres.Sql;
  let supabaseUrl: string;
  let publishableKey: string;
  const createdUserIds: string[] = [];
  const createdOrgIds: string[] = [];
  const createdProductIds: string[] = [];

  beforeAll(async () => {
    const publicEnv = getPublicEnv();
    const serverEnv = getServerEnv();
    if (
      !publicEnv.supabase.configured ||
      !publicEnv.supabase.url ||
      !publicEnv.supabase.publishableKey ||
      !serverEnv.databaseUrl
    ) {
      throw new Error(
        "Local Supabase environment variables and DATABASE_URL are required for plan/pricing DB tests.",
      );
    }
    supabaseUrl = publicEnv.supabase.url;
    publishableKey = publicEnv.supabase.publishableKey;
    sql = postgres(serverEnv.databaseUrl, { max: 5 });

    await sql`
      ALTER TABLE public.organization_subscription_events
      DISABLE TRIGGER organization_subscription_events_immutable
    `;
    await sql`
      DELETE FROM public.organization_subscription_events
      WHERE organization_id IN (SELECT id FROM public.organizations WHERE slug LIKE 'plan-db-org-%')
    `;
    await sql`
      ALTER TABLE public.organization_subscription_events
      ENABLE TRIGGER organization_subscription_events_immutable
    `;
    await sql`
      DELETE FROM public.organization_subscriptions
      WHERE organization_id IN (SELECT id FROM public.organizations WHERE slug LIKE 'plan-db-org-%')
    `;
    await sql`
      DELETE FROM public.product_plan_prices
      WHERE plan_id IN (
        SELECT pl.id FROM public.product_plans pl
        JOIN public.platform_products pp ON pp.id = pl.product_id
        WHERE pp.module_id LIKE 'plan-db-prod-%'
      )
    `;
    await sql`
      DELETE FROM public.product_plans
      WHERE product_id IN (SELECT id FROM public.platform_products WHERE module_id LIKE 'plan-db-prod-%')
    `;
    await sql`DELETE FROM public.platform_products WHERE module_id LIKE 'plan-db-prod-%'`;
    await sql`DELETE FROM public.organizations WHERE slug LIKE 'plan-db-org-%'`;
    await sql`
      DELETE FROM public.platform_administrators
      WHERE user_id IN (SELECT id FROM auth.users WHERE email LIKE 'plan-db-%@example.com')
    `;
    await sql`DELETE FROM auth.users WHERE email LIKE 'plan-db-%@example.com'`;
  });

  afterAll(async () => {
    try {
      if (createdOrgIds.length > 0) {
        await sql`
          ALTER TABLE public.organization_subscription_events
          DISABLE TRIGGER organization_subscription_events_immutable
        `;
        await sql`
          DELETE FROM public.organization_subscription_events
          WHERE organization_id = ANY(${createdOrgIds}::uuid[])
        `;
        await sql`
          ALTER TABLE public.organization_subscription_events
          ENABLE TRIGGER organization_subscription_events_immutable
        `;
        await sql`
          DELETE FROM public.organization_subscriptions
          WHERE organization_id = ANY(${createdOrgIds}::uuid[])
        `;
        await sql`
          DELETE FROM public.organization_product_access
          WHERE organization_id = ANY(${createdOrgIds}::uuid[])
        `;
      }
      if (createdProductIds.length > 0) {
        await sql`
          DELETE FROM public.product_plan_prices
          WHERE plan_id IN (
            SELECT id FROM public.product_plans WHERE product_id = ANY(${createdProductIds}::uuid[])
          )
        `;
        await sql`
          DELETE FROM public.product_plans
          WHERE product_id = ANY(${createdProductIds}::uuid[])
        `;
        await sql`
          DELETE FROM public.platform_products
          WHERE id = ANY(${createdProductIds}::uuid[])
        `;
      }
      if (createdOrgIds.length > 0) {
        await sql`DELETE FROM public.organizations WHERE id = ANY(${createdOrgIds}::uuid[])`;
      }
      if (createdUserIds.length > 0) {
        await sql`
          ALTER TABLE public.platform_admin_audit_events
          DISABLE TRIGGER platform_admin_audit_events_immutable
        `;
        await sql`
          DELETE FROM public.platform_admin_audit_events
          WHERE actor_user_id = ANY(${createdUserIds}::uuid[])
        `;
        await sql`
          ALTER TABLE public.platform_admin_audit_events
          ENABLE TRIGGER platform_admin_audit_events_immutable
        `;
        await sql`
          DELETE FROM public.platform_administrators
          WHERE user_id = ANY(${createdUserIds}::uuid[])
        `;
        await sql`DELETE FROM auth.users WHERE id = ANY(${createdUserIds}::uuid[])`;
      }
    } finally {
      await sql.end();
    }
  });

  it("enforces RLS, client zero-write privileges, admin role separation, and function ACLs on plans and prices", async () => {
    const [rlsState] = await sql`
      SELECT bool_and(c.relrowsecurity) AS all_rls_enabled
      FROM pg_class AS c
      JOIN pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname IN ('product_plans', 'product_plan_prices')
    `;
    expect(rlsState?.all_rls_enabled).toBe(true);

    // Function execute privileges verified for every guard/RPC introduced in 04.2.
    const privateFuncs = [
      "private.guard_product_plan_changes()",
      "private.guard_product_plan_price_changes()",
      "private.create_organization_subscription(uuid, uuid, public.subscription_status, uuid, public.subscription_actor_type, timestamptz, timestamptz, timestamptz, jsonb, uuid, uuid)",
    ];
    for (const sig of privateFuncs) {
      const [row] = await sql`
        SELECT
          has_function_privilege('anon', ${sig}, 'EXECUTE') AS can_anon,
          has_function_privilege('authenticated', ${sig}, 'EXECUTE') AS can_auth,
          has_function_privilege('service_role', ${sig}, 'EXECUTE') AS can_service,
          has_function_privilege('postgres', ${sig}, 'EXECUTE') AS can_postgres
      `;
      expect(row?.can_anon).toBe(false);
      expect(row?.can_auth).toBe(false);
      expect(row?.can_service).toBe(false);
      expect(row?.can_postgres).toBe(true);
    }

    const adminRpcFuncs = [
      "public.admin_list_product_plans(uuid)",
      "public.admin_list_product_plan_prices(uuid)",
      "public.admin_create_product_plan(uuid, text, text, text, integer)",
      "public.admin_update_draft_product_plan(uuid, text, text, boolean, integer)",
      "public.admin_transition_product_plan_status(uuid, public.product_plan_status)",
      "public.admin_create_product_plan_price(uuid, public.billing_interval, text, bigint, timestamptz, timestamptz)",
      "public.admin_publish_product_plan_price(uuid, timestamptz)",
      "public.admin_retire_product_plan_price(uuid)",
    ];
    for (const sig of adminRpcFuncs) {
      const [row] = await sql`
        SELECT
          has_function_privilege('anon', ${sig}, 'EXECUTE') AS can_anon,
          has_function_privilege('authenticated', ${sig}, 'EXECUTE') AS can_auth,
          has_function_privilege('service_role', ${sig}, 'EXECUTE') AS can_service
      `;
      expect(row?.can_anon).toBe(false);
      expect(row?.can_service).toBe(false);
      expect(row?.can_auth).toBe(true);
    }

    const superAdmin = await signUpTestUser(supabaseUrl, publishableKey, "super");
    const operator = await signUpTestUser(supabaseUrl, publishableKey, "oper");
    const revokedAdmin = await signUpTestUser(supabaseUrl, publishableKey, "rev");
    const orgOwner = await signUpTestUser(supabaseUrl, publishableKey, "cust");
    createdUserIds.push(superAdmin.id, operator.id, revokedAdmin.id, orgOwner.id);

    await sql`
      INSERT INTO public.platform_administrators (user_id, role, status, revoked_at)
      VALUES
        (${superAdmin.id}::uuid, 'super_admin', 'active', NULL),
        (${operator.id}::uuid, 'operator', 'active', NULL),
        (${revokedAdmin.id}::uuid, 'super_admin', 'revoked', now())
    `;

    const suffix = crypto.randomUUID().slice(0, 6);
    const [pubProd] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`plan-db-prod-acl-${suffix}`}, 'ACL Product', 'Commercial product', 'published')
      RETURNING id::text AS id
    `;
    createdProductIds.push(pubProd!.id);

    // Anon fails closed on both tables.
    const anonClient = createStatelessClient(supabaseUrl, publishableKey);
    const anonPlans = await anonClient.from("product_plans").select("*");
    const anonPrices = await anonClient.from("product_plan_prices").select("*");
    expect(anonPlans.error?.code).toBe("42501");
    expect(anonPrices.error?.code).toBe("42501");

    // Authenticated customer cannot directly mutate product_plans or product_plan_prices.
    const directPlanInsert = await orgOwner.client.from("product_plans").insert({
      product_id: pubProd!.id,
      code: "starter",
      name: "Starter",
    });
    expect(directPlanInsert.error?.code).toBe("42501");

    const directPriceInsert = await orgOwner.client.from("product_plan_prices").insert({
      plan_id: crypto.randomUUID(),
      billing_interval: "monthly",
      currency: "USD",
      unit_amount_minor: 1900,
    });
    expect(directPriceInsert.error?.code).toBe("42501");

    // Customer owner and revoked super_admin are blocked from all admin plan/price RPCs.
    const custCreate = await orgOwner.client.rpc("admin_create_product_plan", {
      p_product_id: pubProd!.id,
      p_code: "hacker",
      p_name: "Hacker Plan",
    });
    expect(custCreate.error?.code).toBe("42501");

    const revCreate = await revokedAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: pubProd!.id,
      p_code: "revoked",
      p_name: "Revoked Plan",
    });
    expect(revCreate.error?.code).toBe("42501");

    const custList = await orgOwner.client.rpc("admin_list_product_plans", {});
    expect(custList.error?.code).toBe("42501");

    // Operator can read admin plans/prices, cannot write them (super_admin required).
    const opListPlans = await operator.client.rpc("admin_list_product_plans", {});
    expect(opListPlans.error).toBeNull();
    const opListPrices = await operator.client.rpc("admin_list_product_plan_prices", {});
    expect(opListPrices.error).toBeNull();
    const opCreate = await operator.client.rpc("admin_create_product_plan", {
      p_product_id: pubProd!.id,
      p_code: "op-attempt",
      p_name: "Operator Plan",
    });
    expect(opCreate.error?.code).toBe("42501");

    // Raw SQL call with auth.uid() IS NULL to admin RPC rejects too (actor identity required).
    await expect(
      sql`
        SELECT * FROM public.admin_create_product_plan(
          ${pubProd!.id}::uuid, 'spoof', 'Spoofed Plan'
        )
      `,
    ).rejects.toThrow(/super_admin role required/i);

    // Super admin creates draft plan -> verifies created_by matches auth.uid() & audit log recorded!
    const createdPlan = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: pubProd!.id,
      p_code: "starter",
      p_name: "Starter",
      p_description: "Initial starter tier",
      p_display_order: 10,
    });
    expect(createdPlan.error).toBeNull();
    expect(createdPlan.data?.created_by).toBe(superAdmin.id);
    expect(createdPlan.data?.status).toBe("draft");

    // Draft plan stays invisible to orgOwner via RLS until published.
    const ownerDraftRead = await orgOwner.client
      .from("product_plans")
      .select("*")
      .eq("id", createdPlan.data!.id);
    expect(ownerDraftRead.data).toEqual([]);

    const [auditRow] = await sql`
      SELECT action, actor_user_id::text AS actor_user_id, target_type, target_id
      FROM public.platform_admin_audit_events
      WHERE target_id = ${createdPlan.data!.id} AND action = 'plan.created'
    `;
    expect(auditRow).toEqual({
      action: "plan.created",
      actor_user_id: superAdmin.id,
      target_type: "product_plan",
      target_id: createdPlan.data!.id,
    });
  });

  it("enforces plan ownership, unique codes, internal-module rejection, and plan/price immutability & exclusion constraints", async () => {
    const superAdmin = await signUpTestUser(supabaseUrl, publishableKey, "rules-admin");
    createdUserIds.push(superAdmin.id);

    await sql`
      INSERT INTO public.platform_administrators (user_id, role, status)
      VALUES (${superAdmin.id}::uuid, 'super_admin', 'active')
    `;

    const suffix = crypto.randomUUID().slice(0, 6);
    const [draftProd] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`plan-db-prod-draft-${suffix}`}, 'Draft Prod', 'Unpublished', 'draft')
      RETURNING id::text AS id
    `;
    const [retiredProd] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`plan-db-prod-ret-${suffix}`}, 'Retired Prod', 'Retired', 'retired')
      RETURNING id::text AS id
    `;
    const [pubProdA] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`plan-db-prod-a-${suffix}`}, 'Product A', 'Published A', 'published')
      RETURNING id::text AS id
    `;
    const [pubProdB] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`plan-db-prod-b-${suffix}`}, 'Product B', 'Published B', 'published')
      RETURNING id::text AS id
    `;
    const [existingProjectsProd] = await sql`
      SELECT id::text AS id
      FROM public.platform_products
      WHERE module_id = 'projects'
      LIMIT 1
    `;
    let projectsProductId = existingProjectsProd?.id;
    if (!projectsProductId) {
      const [insertedProjectsProd] = await sql`
        INSERT INTO public.platform_products (module_id, name, description, status)
        VALUES ('projects', 'Internal Projects', 'Internal only', 'published')
        ON CONFLICT (module_id) DO NOTHING
        RETURNING id::text AS id
      `;
      if (insertedProjectsProd?.id) {
        projectsProductId = insertedProjectsProd.id;
        createdProductIds.push(projectsProductId);
      } else {
        const [reselectedProjectsProd] = await sql`
          SELECT id::text AS id
          FROM public.platform_products
          WHERE module_id = 'projects'
          LIMIT 1
        `;
        projectsProductId = reselectedProjectsProd!.id;
      }
    }
    createdProductIds.push(draftProd!.id, retiredProd!.id, pubProdA!.id, pubProdB!.id);

    // Internal 'projects' and 'retired' products cannot hold commercial plans.
    const projPlanAttempt = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: projectsProductId,
      p_code: "projects-pro",
      p_name: "Projects Pro",
    });
    expect(projPlanAttempt.error?.message).toMatch(
      /Internal modules cannot define commercial plans/i,
    );

    const retiredPlanAttempt = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: retiredProd!.id,
      p_code: "retired-pro",
      p_name: "Retired Pro",
    });
    expect(retiredPlanAttempt.error?.message).toMatch(
      /Retired catalog products cannot create new plans/i,
    );

    // Draft product can own a draft plan, but CANNOT publish the plan until product is published.
    const draftProdPlan = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: draftProd!.id,
      p_code: "early",
      p_name: "Early Access",
    });
    expect(draftProdPlan.error).toBeNull();
    const publishUnderDraftProd = await superAdmin.client.rpc(
      "admin_transition_product_plan_status",
      {
        p_plan_id: draftProdPlan.data!.id,
        p_target_status: "published",
      },
    );
    expect(publishUnderDraftProd.error?.message).toMatch(/parent catalog product is published/i);

    // Create draft plan on pubProdA, reject duplicate code in pubProdA, allow SAME code in pubProdB!
    const planA = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: pubProdA!.id,
      p_code: "pro",
      p_name: "Pro Draft",
    });
    expect(planA.error).toBeNull();

    const dupPlanA = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: pubProdA!.id,
      p_code: "pro",
      p_name: "Duplicate Pro",
    });
    expect(dupPlanA.error?.code).toBe("23505");

    const planB = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: pubProdB!.id,
      p_code: "pro",
      p_name: "Product B Pro",
    });
    expect(planB.error).toBeNull();

    // Update draft plan details succeeds while draft.
    const updatedDraft = await superAdmin.client.rpc("admin_update_draft_product_plan", {
      p_plan_id: planA.data!.id,
      p_name: "Pro Tier",
      p_description: "Full commercial features",
      p_display_order: 20,
    });
    expect(updatedDraft.error).toBeNull();
    expect(updatedDraft.data?.name).toBe("Pro Tier");

    // Immutable code / product_id even directly in SQL.
    await expect(
      sql`UPDATE public.product_plans SET code = 'changed' WHERE id = ${planA.data!.id}::uuid`,
    ).rejects.toThrow(/cannot be modified/i);

    await expect(
      sql`UPDATE public.product_plans SET product_id = ${pubProdB!.id}::uuid WHERE id = ${planA.data!.id}::uuid`,
    ).rejects.toThrow(/cannot be modified/i);

    // Cannot publish a price while parent plan is still draft.
    const draftPlanPrice = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: planA.data!.id,
      p_billing_interval: "monthly",
      p_currency: "usd",
      p_unit_amount_minor: 4900,
    });
    expect(draftPlanPrice.error).toBeNull();
    expect(draftPlanPrice.data?.currency).toBe("USD");

    const pubPriceTooEarly = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: draftPlanPrice.data!.id,
    });
    expect(pubPriceTooEarly.error?.message).toMatch(/draft or archived plan/i);

    // Negative amounts & malformed currencies rejected cleanly.
    const negPrice = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: planA.data!.id,
      p_billing_interval: "monthly",
      p_currency: "USD",
      p_unit_amount_minor: -100,
    });
    expect(negPrice.error?.code).toBe("23514");

    const badCurrency = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: planA.data!.id,
      p_billing_interval: "monthly",
      p_currency: "U1",
      p_unit_amount_minor: 1000,
    });
    expect(badCurrency.error?.code).toBe("22023");

    // Publish planA -> draft edits rejected, publish revert to draft rejected, publish price succeeds!
    const publishedPlanA = await superAdmin.client.rpc("admin_transition_product_plan_status", {
      p_plan_id: planA.data!.id,
      p_target_status: "published",
    });
    expect(publishedPlanA.error).toBeNull();
    expect(publishedPlanA.data?.published_at).toBeTruthy();

    const editPublishedPlan = await superAdmin.client.rpc("admin_update_draft_product_plan", {
      p_plan_id: planA.data!.id,
      p_name: "Renamed Published",
      p_display_order: 5,
    });
    expect(editPublishedPlan.error?.message).toMatch(/Only draft product plans/i);

    const revertPlan = await superAdmin.client.rpc("admin_transition_product_plan_status", {
      p_plan_id: planA.data!.id,
      p_target_status: "draft",
    });
    expect(revertPlan.error).toBeTruthy();

    const pubPrice1 = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: draftPlanPrice.data!.id,
    });
    expect(pubPrice1.error).toBeNull();
    expect(pubPrice1.data?.status).toBe("published");

    // Published price is strictly immutable (cannot change amount, currency, interval, or effective_from).
    await expect(
      sql`UPDATE public.product_plan_prices SET unit_amount_minor = 9900 WHERE id = ${pubPrice1.data!.id}::uuid`,
    ).rejects.toThrow(/Published plan prices are immutable/i);

    await expect(
      sql`UPDATE public.product_plan_prices SET currency = 'EUR' WHERE id = ${pubPrice1.data!.id}::uuid`,
    ).rejects.toThrow(/Published plan prices are immutable/i);

    // Non-overlapping published price exclusion: second open-ended monthly/USD price for planA FAILS (23P01),
    // while different billing interval (annual/USD) and different currency (monthly/EUR) SUCCEED!
    const overlappingMonthlyUsd = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: planA.data!.id,
      p_billing_interval: "monthly",
      p_currency: "USD",
      p_unit_amount_minor: 5900,
    });
    expect(overlappingMonthlyUsd.error).toBeNull();

    const overlapPublishRes = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: overlappingMonthlyUsd.data!.id,
    });
    expect(overlapPublishRes.error?.code).toBe("23P01");

    const annualUsdDraft = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: planA.data!.id,
      p_billing_interval: "annual",
      p_currency: "USD",
      p_unit_amount_minor: 49000,
    });
    const annualUsdPub = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: annualUsdDraft.data!.id,
    });
    expect(annualUsdPub.error).toBeNull();

    const monthlyEurDraft = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: planA.data!.id,
      p_billing_interval: "monthly",
      p_currency: "EUR",
      p_unit_amount_minor: 4500,
    });
    const monthlyEurPub = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: monthlyEurDraft.data!.id,
    });
    expect(monthlyEurPub.error).toBeNull();

    // Non-overlapping finite effective windows on the same plan + interval + currency SUCCEED.
    const tBase = Date.now() + 86_400_000;
    const tW1Start = new Date(tBase).toISOString();
    const tW1End = new Date(tBase + 86_400_000 * 10).toISOString();
    const tW2End = new Date(tBase + 86_400_000 * 20).toISOString();

    const jpyW1Draft = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: planA.data!.id,
      p_billing_interval: "monthly",
      p_currency: "JPY",
      p_unit_amount_minor: 5000,
      p_effective_from: tW1Start,
      p_effective_until: tW1End,
    });
    expect(
      (
        await superAdmin.client.rpc("admin_publish_product_plan_price", {
          p_price_id: jpyW1Draft.data!.id,
        })
      ).error,
    ).toBeNull();

    const jpyW2Draft = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: planA.data!.id,
      p_billing_interval: "monthly",
      p_currency: "JPY",
      p_unit_amount_minor: 6000,
      p_effective_from: tW1End,
      p_effective_until: tW2End,
    });
    expect(
      (
        await superAdmin.client.rpc("admin_publish_product_plan_price", {
          p_price_id: jpyW2Draft.data!.id,
        })
      ).error,
    ).toBeNull();

    // Retiring pubPrice1 preserves its amount & currency, then allows publishing overlappingMonthlyUsd cleanly!
    const retiredPrice1 = await superAdmin.client.rpc("admin_retire_product_plan_price", {
      p_price_id: pubPrice1.data!.id,
    });
    expect(retiredPrice1.error).toBeNull();
    expect(retiredPrice1.data?.status).toBe("retired");
    expect(retiredPrice1.data?.unit_amount_minor).toBe(4900);
    expect(retiredPrice1.data?.currency).toBe("USD");
    expect(retiredPrice1.data?.retired_at).toBeTruthy();

    const pubNewVersion = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: overlappingMonthlyUsd.data!.id,
    });
    expect(pubNewVersion.error).toBeNull();
    expect(pubNewVersion.data?.status).toBe("published");

    // Deleting a plan referenced by prices is blocked by ON DELETE RESTRICT.
    await expect(
      sql`DELETE FROM public.product_plans WHERE id = ${planA.data!.id}::uuid`,
    ).rejects.toThrow(/violates foreign key/i);
  });

  it("enforces subscription plan/price consistency, immutable commercial snapshots, legacy compatibility, and zero product access sync", async () => {
    const superAdmin = await signUpTestUser(supabaseUrl, publishableKey, "sub-admin");
    const ownerA = await signUpTestUser(supabaseUrl, publishableKey, "sub-owner-a");
    const ownerB = await signUpTestUser(supabaseUrl, publishableKey, "sub-owner-b");
    createdUserIds.push(superAdmin.id, ownerA.id, ownerB.id);

    await sql`
      INSERT INTO public.platform_administrators (user_id, role, status)
      VALUES (${superAdmin.id}::uuid, 'super_admin', 'active')
    `;

    const suffix = crypto.randomUUID().slice(0, 6);
    const { data: orgA } = await ownerA.client.rpc("create_organization", {
      org_name: `Plan Sub Org A ${suffix}`,
      org_slug: `plan-db-org-a-${suffix}`,
    });
    const { data: orgB } = await ownerB.client.rpc("create_organization", {
      org_name: `Plan Sub Org B ${suffix}`,
      org_slug: `plan-db-org-b-${suffix}`,
    });
    createdOrgIds.push(orgA!.id, orgB!.id);

    const [prod1] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`plan-db-prod-sub1-${suffix}`}, 'Sub Prod 1', 'Commercial 1', 'published')
      RETURNING id::text AS id
    `;
    const [prod2] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`plan-db-prod-sub2-${suffix}`}, 'Sub Prod 2', 'Commercial 2', 'published')
      RETURNING id::text AS id
    `;
    createdProductIds.push(prod1!.id, prod2!.id);

    // Set up published plan1 + draft plan + published price v1 + future price on prod1, plus published plan2 on prod2.
    const plan1Draft = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: prod1!.id,
      p_code: "growth",
      p_name: "Growth",
    });
    await superAdmin.client.rpc("admin_transition_product_plan_status", {
      p_plan_id: plan1Draft.data!.id,
      p_target_status: "published",
    });

    const plan1StillDraft = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: prod1!.id,
      p_code: "enterprise-draft",
      p_name: "Enterprise Draft",
    });

    const plan2Draft = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: prod2!.id,
      p_code: "team",
      p_name: "Team",
    });
    await superAdmin.client.rpc("admin_transition_product_plan_status", {
      p_plan_id: plan2Draft.data!.id,
      p_target_status: "published",
    });

    const price1Draft = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: plan1Draft.data!.id,
      p_billing_interval: "monthly",
      p_currency: "USD",
      p_unit_amount_minor: 9900,
    });
    const price1Pub = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: price1Draft.data!.id,
    });

    const futureStart = new Date(Date.now() + 86_400_000 * 30).toISOString();
    const priceFutureDraft = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: plan1Draft.data!.id,
      p_billing_interval: "annual",
      p_currency: "USD",
      p_unit_amount_minor: 99000,
      p_effective_from: futureStart,
    });
    const priceFuturePub = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: priceFutureDraft.data!.id,
      p_effective_from: futureStart,
    });

    const price2Draft = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: plan2Draft.data!.id,
      p_billing_interval: "monthly",
      p_currency: "USD",
      p_unit_amount_minor: 4900,
    });
    const price2Pub = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: price2Draft.data!.id,
    });

    // Cross-product plan mismatch rejected.
    await expect(
      runWithAuthenticatedSession(
        sql,
        ownerA.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${orgA!.id}::uuid,
            ${prod1!.id}::uuid,
            'active'::public.subscription_status,
            NULL,
            'organization_member'::public.subscription_actor_type,
            NULL, NULL, NULL, '{}'::jsonb,
            ${plan2Draft.data!.id}::uuid,
            ${price2Pub.data!.id}::uuid
          )
        `,
      ),
    ).rejects.toThrow(/published plan belonging to the target product/i);

    // Cross-plan price mismatch rejected.
    await expect(
      runWithAuthenticatedSession(
        sql,
        ownerA.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${orgA!.id}::uuid,
            ${prod1!.id}::uuid,
            'active'::public.subscription_status,
            NULL,
            'organization_member'::public.subscription_actor_type,
            NULL, NULL, NULL, '{}'::jsonb,
            ${plan1Draft.data!.id}::uuid,
            ${price2Pub.data!.id}::uuid
          )
        `,
      ),
    ).rejects.toThrow(/published price belonging to the selected plan/i);

    // Draft plan or future-dated price rejected.
    await expect(
      runWithAuthenticatedSession(
        sql,
        ownerA.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${orgA!.id}::uuid,
            ${prod1!.id}::uuid,
            'active'::public.subscription_status,
            NULL,
            'organization_member'::public.subscription_actor_type,
            NULL, NULL, NULL, '{}'::jsonb,
            ${plan1StillDraft.data!.id}::uuid,
            ${price1Pub.data!.id}::uuid
          )
        `,
      ),
    ).rejects.toThrow(/published plan belonging to the target product/i);

    await expect(
      runWithAuthenticatedSession(
        sql,
        ownerA.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${orgA!.id}::uuid,
            ${prod1!.id}::uuid,
            'active'::public.subscription_status,
            NULL,
            'organization_member'::public.subscription_actor_type,
            NULL, NULL, NULL, '{}'::jsonb,
            ${plan1Draft.data!.id}::uuid,
            ${priceFuturePub.data!.id}::uuid
          )
        `,
      ),
    ).rejects.toThrow(/outside its effective period/i);

    // Partial plan_id without plan_price_id rejected.
    await expect(
      runWithAuthenticatedSession(
        sql,
        ownerA.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${orgA!.id}::uuid,
            ${prod1!.id}::uuid,
            'active'::public.subscription_status,
            NULL,
            'organization_member'::public.subscription_actor_type,
            NULL, NULL, NULL, '{}'::jsonb,
            ${plan1Draft.data!.id}::uuid,
            NULL
          )
        `,
      ),
    ).rejects.toThrow(/Both plan_id and plan_price_id must be provided together/i);

    // Forged SQL direct INSERT snapshot mismatch rejected cleanly!
    await expect(
      sql`
        INSERT INTO public.organization_subscriptions (
          organization_id, product_id, status, started_at, current_period_starts_at, current_period_ends_at,
          plan_id, plan_price_id, plan_code_snapshot, plan_name_snapshot,
          billing_interval_snapshot, currency_snapshot, unit_amount_minor_snapshot
        )
        VALUES (
          ${orgA!.id}::uuid, ${prod1!.id}::uuid, 'active'::public.subscription_status,
          now(), now(), now() + interval '30 days',
          ${plan1Draft.data!.id}::uuid, ${price1Pub.data!.id}::uuid, 'growth', 'Growth',
          'monthly'::public.billing_interval, 'USD', 1
        )
      `,
    ).rejects.toThrow(/snapshots must match the verified plan and price/i);

    // Valid plan-associated subscription captures authoritative snapshot!
    const [subWithPlan] = await runWithAuthenticatedSession(
      sql,
      ownerA.id,
      (tx) => tx`
        SELECT
          id::text AS id,
          plan_id::text AS plan_id,
          plan_price_id::text AS plan_price_id,
          plan_code_snapshot,
          plan_name_snapshot,
          billing_interval_snapshot::text AS billing_interval_snapshot,
          currency_snapshot,
          unit_amount_minor_snapshot
        FROM private.create_organization_subscription(
          ${orgA!.id}::uuid,
          ${prod1!.id}::uuid,
          'trialing'::public.subscription_status,
          NULL,
          'organization_member'::public.subscription_actor_type,
          NULL, NULL, NULL,
          ${sql.json({ source: "plan_db_test" })}::jsonb,
          ${plan1Draft.data!.id}::uuid,
          ${price1Pub.data!.id}::uuid
        )
      `,
    );
    expect(subWithPlan).toEqual({
      id: subWithPlan!.id,
      plan_id: plan1Draft.data!.id,
      plan_price_id: price1Pub.data!.id,
      plan_code_snapshot: "growth",
      plan_name_snapshot: "Growth",
      billing_interval_snapshot: "monthly",
      currency_snapshot: "USD",
      unit_amount_minor_snapshot: "9900",
    });

    // Snapshot columns are strictly immutable on ordinary UPDATE.
    await expect(
      sql`
        UPDATE public.organization_subscriptions
        SET unit_amount_minor_snapshot = 1234
        WHERE id = ${subWithPlan!.id}::uuid
      `,
    ).rejects.toThrow(/commercial snapshots are immutable/i);

    // Retire price1Pub, publish a higher v2 price (14900 USD), and archive plan1!
    // Existing subscription remains valid, keeps 9900 snapshot, and can still transition trialing -> active!
    await superAdmin.client.rpc("admin_retire_product_plan_price", {
      p_price_id: price1Pub.data!.id,
    });
    const price1V2Draft = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: plan1Draft.data!.id,
      p_billing_interval: "monthly",
      p_currency: "USD",
      p_unit_amount_minor: 14900,
    });
    const price1V2Pub = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: price1V2Draft.data!.id,
    });
    expect(price1V2Pub.error).toBeNull();

    // New subscription cannot pick retired price1Pub.
    await expect(
      runWithAuthenticatedSession(
        sql,
        ownerB.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${orgB!.id}::uuid,
            ${prod1!.id}::uuid,
            'active'::public.subscription_status,
            NULL,
            'organization_member'::public.subscription_actor_type,
            NULL, NULL, NULL, '{}'::jsonb,
            ${plan1Draft.data!.id}::uuid,
            ${price1Pub.data!.id}::uuid
          )
        `,
      ),
    ).rejects.toThrow(/published price belonging to the selected plan/i);

    // Archive plan1 -> Org A's existing subscription still works and keeps 9900 USD snapshot;
    // Org B cannot create new subscription on archived plan1 and cannot read Org A's archived plan or retired price!
    const archivedPlan1 = await superAdmin.client.rpc("admin_transition_product_plan_status", {
      p_plan_id: plan1Draft.data!.id,
      p_target_status: "archived",
    });
    expect(archivedPlan1.error).toBeNull();

    await runWithAuthenticatedSession(
      sql,
      ownerA.id,
      (tx) => tx`
        SELECT * FROM private.transition_organization_subscription(
          ${subWithPlan!.id}::uuid,
          'activate',
          NULL,
          'organization_member'::public.subscription_actor_type
        )
      `,
    );

    const [persistedSub] = await sql`
      SELECT status::text AS status, unit_amount_minor_snapshot, plan_name_snapshot
      FROM public.organization_subscriptions
      WHERE id = ${subWithPlan!.id}::uuid
    `;
    expect(persistedSub).toEqual({
      status: "active",
      unit_amount_minor_snapshot: "9900",
      plan_name_snapshot: "Growth",
    });

    await expect(
      runWithAuthenticatedSession(
        sql,
        ownerB.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${orgB!.id}::uuid,
            ${prod1!.id}::uuid,
            'active'::public.subscription_status,
            NULL,
            'organization_member'::public.subscription_actor_type,
            NULL, NULL, NULL, '{}'::jsonb,
            ${plan1Draft.data!.id}::uuid,
            ${price1V2Pub.data!.id}::uuid
          )
        `,
      ),
    ).rejects.toThrow(/published plan belonging to the target product/i);

    // Tenant RLS isolation: ownerA can still see their subscribed archived plan & retired price; ownerB cannot!
    const orgAPlanRead = await ownerA.client
      .from("product_plans")
      .select("id, status")
      .eq("id", plan1Draft.data!.id);
    expect(orgAPlanRead.data).toHaveLength(1);

    const orgBPlanRead = await ownerB.client
      .from("product_plans")
      .select("id, status")
      .eq("id", plan1Draft.data!.id);
    expect(orgBPlanRead.data).toEqual([]);

    const orgAPriceRead = await ownerA.client
      .from("product_plan_prices")
      .select("id, status")
      .eq("id", price1Pub.data!.id);
    expect(orgAPriceRead.data).toHaveLength(1);

    const orgBPriceRead = await ownerB.client
      .from("product_plan_prices")
      .select("id, status")
      .eq("id", price1Pub.data!.id);
    expect(orgBPriceRead.data).toEqual([]);

    // Legacy Milestone 04.1 subscription without plan association remains compatible on prod2.
    const [legacySub] = await runWithAuthenticatedSession(
      sql,
      ownerA.id,
      (tx) => tx`
        SELECT id::text AS id, plan_id, plan_price_id
        FROM private.create_organization_subscription(
          ${orgA!.id}::uuid,
          ${prod2!.id}::uuid,
          'active'::public.subscription_status,
          NULL,
          'organization_member'::public.subscription_actor_type
        )
      `,
    );
    expect(legacySub?.plan_id).toBeNull();
    expect(legacySub?.plan_price_id).toBeNull();

    // Zero automatic organization_product_access synchronization.
    const accessRows = await sql`
      SELECT * FROM public.organization_product_access
      WHERE organization_id = ${orgA!.id}::uuid
    `;
    expect(accessRows).toEqual([]);
  });

  it("enforces strict trusted actor attribution and authoritative ISO 4217 currency allowlist across prices and snapshots", async () => {
    const superAdmin = await signUpTestUser(supabaseUrl, publishableKey, "corr-admin");
    const owner = await signUpTestUser(supabaseUrl, publishableKey, "corr-owner");
    const otherUser = await signUpTestUser(supabaseUrl, publishableKey, "corr-other");
    createdUserIds.push(superAdmin.id, owner.id, otherUser.id);

    await sql`
      INSERT INTO public.platform_administrators (user_id, role, status)
      VALUES (${superAdmin.id}::uuid, 'super_admin', 'active')
    `;

    const suffix = crypto.randomUUID().slice(0, 6);
    const { data: org } = await owner.client.rpc("create_organization", {
      org_name: `Corr Org ${suffix}`,
      org_slug: `plan-db-org-corr-${suffix}`,
    });
    createdOrgIds.push(org!.id);

    const [prod1] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`plan-db-prod-c1-${suffix}`}, 'Corr Prod 1', 'Currency & Actor 1', 'published')
      RETURNING id::text AS id
    `;
    const [prod2] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`plan-db-prod-c2-${suffix}`}, 'Corr Prod 2', 'Currency & Actor 2', 'published')
      RETURNING id::text AS id
    `;
    const [prod3] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`plan-db-prod-c3-${suffix}`}, 'Corr Prod 3', 'Currency & Actor 3', 'published')
      RETURNING id::text AS id
    `;
    createdProductIds.push(prod1!.id, prod2!.id, prod3!.id);

    const plan1 = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: prod1!.id,
      p_code: "starter",
      p_name: "Starter",
    });
    await superAdmin.client.rpc("admin_transition_product_plan_status", {
      p_plan_id: plan1.data!.id,
      p_target_status: "published",
    });

    const plan2 = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: prod2!.id,
      p_code: "starter",
      p_name: "Starter",
    });
    await superAdmin.client.rpc("admin_transition_product_plan_status", {
      p_plan_id: plan2.data!.id,
      p_target_status: "published",
    });

    const plan3 = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: prod3!.id,
      p_code: "starter",
      p_name: "Starter",
    });
    await superAdmin.client.rpc("admin_transition_product_plan_status", {
      p_plan_id: plan3.data!.id,
      p_target_status: "published",
    });

    // -------------------------------------------------------------------------
    // Correction B: Authoritative ISO 4217 Currency Allowlist & Normalization
    // -------------------------------------------------------------------------
    // iso_4217_currencies is RLS-protected, read-only for authenticated, closed for anon.
    const anonClient = createStatelessClient(supabaseUrl, publishableKey);
    const anonCurr = await anonClient.from("iso_4217_currencies").select("*").limit(5);
    expect(anonCurr.error?.code).toBe("42501");

    const ownerCurr = await owner.client
      .from("iso_4217_currencies")
      .select("code, minor_units")
      .in("code", ["USD", "JPY", "KWD"]);
    expect(ownerCurr.error).toBeNull();
    expect(ownerCurr.data).toHaveLength(3);

    // Client cannot mutate iso_4217_currencies directly.
    const ownerCurrInsert = await owner.client
      .from("iso_4217_currencies")
      .insert({ code: "ZZZ", minor_units: 2 });
    expect(ownerCurrInsert.error?.code).toBe("42501");

    // Valid ISO 4217 codes including lowercase + whitespace normalization at input boundary.
    const normalizedGbp = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: plan1.data!.id,
      p_billing_interval: "monthly",
      p_currency: "  gbp  ",
      p_unit_amount_minor: 3900,
    });
    expect(normalizedGbp.error).toBeNull();
    expect(normalizedGbp.data?.currency).toBe("GBP");

    const validJpy = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: plan2.data!.id,
      p_billing_interval: "monthly",
      p_currency: "JPY",
      p_unit_amount_minor: 4500,
    });
    expect(validJpy.error).toBeNull();

    const validUsd = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: plan3.data!.id,
      p_billing_interval: "annual",
      p_currency: "usd",
      p_unit_amount_minor: 29900,
    });
    expect(validUsd.error).toBeNull();

    const gbpPub = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: normalizedGbp.data!.id,
    });
    expect(gbpPub.error).toBeNull();
    await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: validJpy.data!.id,
    });
    const usdPub = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: validUsd.data!.id,
    });
    expect(usdPub.error).toBeNull();

    // Malformed currencies rejected cleanly via RPC and direct SQL.
    for (const malformed of ["", "US", "USDD", "U1A", "  u1  "]) {
      const res = await superAdmin.client.rpc("admin_create_product_plan_price", {
        p_plan_id: plan1.data!.id,
        p_billing_interval: "annual",
        p_currency: malformed,
        p_unit_amount_minor: 1000,
      });
      expect(res.error?.code).toBe("22023");
    }

    await expect(
      sql`
        INSERT INTO public.product_plan_prices (
          plan_id, billing_interval, currency, unit_amount_minor
        )
        VALUES (${plan1.data!.id}::uuid, 'annual'::public.billing_interval, 'usd', 1000)
      `,
    ).rejects.toThrow(
      /Unsupported or inactive ISO 4217 currency|product_plan_prices_currency_iso/i,
    );

    // Syntactically valid 3-letter but unsupported/test/metal/retired ISO 4217 codes rejected!
    for (const unsupported of ["ZZZ", "FOO", "ABC", "XXX", "XTS", "XAU", "HRK", "  zzz "]) {
      const rpcRes = await superAdmin.client.rpc("admin_create_product_plan_price", {
        p_plan_id: plan1.data!.id,
        p_billing_interval: "annual",
        p_currency: unsupported,
        p_unit_amount_minor: 1000,
      });
      expect(rpcRes.error?.code).toBe("22023");
      expect(rpcRes.error?.message).toMatch(/Unsupported or inactive ISO 4217 currency/i);
    }

    // Direct SQL INSERT into product_plan_prices & organization_subscriptions with unsupported 'ZZZ' fails too!
    await expect(
      sql`
        INSERT INTO public.product_plan_prices (
          plan_id, billing_interval, currency, unit_amount_minor
        )
        VALUES (${plan1.data!.id}::uuid, 'annual'::public.billing_interval, 'ZZZ', 1000)
      `,
    ).rejects.toThrow(/Unsupported or inactive ISO 4217 currency|product_plan_prices_currency_fk/i);

    await expect(
      sql`
        INSERT INTO public.organization_subscriptions (
          organization_id, product_id, status, started_at, current_period_starts_at, current_period_ends_at,
          plan_id, plan_price_id, plan_code_snapshot, plan_name_snapshot,
          billing_interval_snapshot, currency_snapshot, unit_amount_minor_snapshot
        )
        VALUES (
          ${org!.id}::uuid, ${prod1!.id}::uuid, 'active'::public.subscription_status,
          now(), now(), now() + interval '30 days',
          ${plan1.data!.id}::uuid, ${gbpPub.data!.id}::uuid, 'starter', 'Starter',
          'monthly'::public.billing_interval, 'ZZZ', 3900
        )
      `,
    ).rejects.toThrow(
      /snapshots must match the verified plan and price|org_sub_currency_snapshot_fk/i,
    );

    // Deactivating a currency in a transaction blocks new prices in that currency without removing historical FKs.
    await expect(
      sql.begin(async (tx) => {
        await tx`UPDATE public.iso_4217_currencies SET is_active = false WHERE code = 'CHF'`;
        await expect(
          tx.savepoint(
            (sp) => sp`
              INSERT INTO public.product_plan_prices (
                plan_id, billing_interval, currency, unit_amount_minor
              )
              VALUES (${plan1.data!.id}::uuid, 'annual'::public.billing_interval, 'CHF', 5000)
            `,
          ),
        ).rejects.toThrow(/Unsupported or inactive ISO 4217 currency/i);
        throw new Error("ROLLBACK_INACTIVE_CURRENCY");
      }),
    ).rejects.toThrow("ROLLBACK_INACTIVE_CURRENCY");

    // -------------------------------------------------------------------------
    // Correction A: Trusted Actor Attribution on Plan-Backed Subscriptions
    // -------------------------------------------------------------------------
    // 1. auth.uid() IS NULL with forged organization owner ID -> rejected!
    await expect(
      sql`
        SELECT * FROM private.create_organization_subscription(
          ${org!.id}::uuid, ${prod1!.id}::uuid, 'active'::public.subscription_status,
          ${owner.id}::uuid, 'organization_member'::public.subscription_actor_type,
          NULL, NULL, NULL, '{}'::jsonb,
          ${plan1.data!.id}::uuid, ${gbpPub.data!.id}::uuid
        )
      `,
    ).rejects.toThrow(/authenticated session identity and role/i);

    // 2. auth.uid() IS NULL with forged active super_admin ID -> rejected!
    await expect(
      sql`
        SELECT * FROM private.create_organization_subscription(
          ${org!.id}::uuid, ${prod1!.id}::uuid, 'active'::public.subscription_status,
          ${superAdmin.id}::uuid, 'platform_admin'::public.subscription_actor_type,
          NULL, NULL, NULL, '{}'::jsonb,
          ${plan1.data!.id}::uuid, ${gbpPub.data!.id}::uuid
        )
      `,
    ).rejects.toThrow(/authenticated session identity and role/i);

    // 3. JWT sub claim WITHOUT authenticated role (missing role or service_role) -> rejected!
    await expect(
      sql.begin(async (tx) => {
        await tx`SELECT set_config('request.jwt.claim.sub', ${superAdmin.id}, true)`;
        await tx`
          SELECT * FROM private.create_organization_subscription(
            ${org!.id}::uuid, ${prod1!.id}::uuid, 'active'::public.subscription_status,
            NULL, 'platform_admin'::public.subscription_actor_type,
            NULL, NULL, NULL, '{}'::jsonb,
            ${plan1.data!.id}::uuid, ${gbpPub.data!.id}::uuid
          )
        `;
      }),
    ).rejects.toThrow(/authenticated session identity and role/i);

    // 4. Forging created_by or human event actor under auth.uid() IS NULL -> rejected by triggers too!
    await expect(
      sql`
        INSERT INTO public.organization_subscriptions (
          organization_id, product_id, status, created_by
        )
        VALUES (${org!.id}::uuid, ${prod1!.id}::uuid, 'pending'::public.subscription_status, ${owner.id}::uuid)
      `,
    ).rejects.toThrow(/created_by must match authenticated session identity/i);

    // 5. Authenticated owner spoofing another actor ID -> rejected!
    await expect(
      runWithAuthenticatedSession(
        sql,
        owner.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${org!.id}::uuid, ${prod1!.id}::uuid, 'active'::public.subscription_status,
            ${otherUser.id}::uuid, 'organization_member'::public.subscription_actor_type,
            NULL, NULL, NULL, '{}'::jsonb,
            ${plan1.data!.id}::uuid, ${gbpPub.data!.id}::uuid
          )
        `,
      ),
    ).rejects.toThrow(/Actor identity mismatch/i);

    // 6. Legitimate authenticated organization owner -> verified created_by, snapshot, & event actor!
    const [orgOwnedSub] = await runWithAuthenticatedSession(
      sql,
      owner.id,
      (tx) => tx`
        SELECT id::text AS id, created_by::text AS created_by, currency_snapshot, unit_amount_minor_snapshot
        FROM private.create_organization_subscription(
          ${org!.id}::uuid, ${prod1!.id}::uuid, 'active'::public.subscription_status,
          NULL, 'organization_member'::public.subscription_actor_type,
          NULL, NULL, NULL, '{}'::jsonb,
          ${plan1.data!.id}::uuid, ${gbpPub.data!.id}::uuid
        )
      `,
    );
    expect(orgOwnedSub).toEqual({
      id: orgOwnedSub!.id,
      created_by: owner.id,
      currency_snapshot: "GBP",
      unit_amount_minor_snapshot: "3900",
    });

    // 7. Legitimate authenticated active platform admin -> verified created_by, snapshot, & event actor!
    const [adminOwnedSub] = await runWithAuthenticatedSession(
      sql,
      superAdmin.id,
      (tx) => tx`
        SELECT id::text AS id, created_by::text AS created_by, currency_snapshot, unit_amount_minor_snapshot
        FROM private.create_organization_subscription(
          ${org!.id}::uuid, ${prod2!.id}::uuid, 'trialing'::public.subscription_status,
          NULL, 'platform_admin'::public.subscription_actor_type,
          NULL, NULL, NULL, '{}'::jsonb,
          ${plan2.data!.id}::uuid, ${validJpy.data!.id}::uuid
        )
      `,
    );
    expect(adminOwnedSub).toEqual({
      id: adminOwnedSub!.id,
      created_by: superAdmin.id,
      currency_snapshot: "JPY",
      unit_amount_minor_snapshot: "4500",
    });

    // 8. Legitimate system operation (auth.uid() IS NULL, actor_user_id = NULL) -> succeeds with NULL actors!
    const [sysSub] = await sql`
      SELECT id::text AS id, created_by::text AS created_by, currency_snapshot, unit_amount_minor_snapshot
      FROM private.create_organization_subscription(
        ${org!.id}::uuid, ${prod3!.id}::uuid, 'active'::public.subscription_status,
        NULL, 'system'::public.subscription_actor_type,
        NULL, NULL, NULL, '{}'::jsonb,
        ${plan3.data!.id}::uuid, ${usdPub.data!.id}::uuid
      )
    `;
    expect(sysSub).toEqual({
      id: sysSub!.id,
      created_by: null,
      currency_snapshot: "USD",
      unit_amount_minor_snapshot: "29900",
    });
    const [sysEvent] = await sql`
      SELECT actor_user_id::text AS actor_user_id, actor_type::text AS actor_type
      FROM public.organization_subscription_events
      WHERE subscription_id = ${sysSub!.id}::uuid
    `;
    expect(sysEvent).toEqual({ actor_user_id: null, actor_type: "system" });
  });

  it("enforces Stage 3 RPCs: admin_update_draft_product_plan_price and public.create_organization_subscription", async () => {
    const superAdmin = await signUpTestUser(supabaseUrl, publishableKey, "s3-superadmin");
    const operator = await signUpTestUser(supabaseUrl, publishableKey, "s3-operator");
    const orgOwner = await signUpTestUser(supabaseUrl, publishableKey, "s3-owner");
    const orgAdmin = await signUpTestUser(supabaseUrl, publishableKey, "s3-org-admin");
    const orgMember = await signUpTestUser(supabaseUrl, publishableKey, "s3-member");
    const outsider = await signUpTestUser(supabaseUrl, publishableKey, "s3-outsider");
    createdUserIds.push(
      superAdmin.id,
      operator.id,
      orgOwner.id,
      orgAdmin.id,
      orgMember.id,
      outsider.id,
    );

    const moduleIdOwner = `mod-s3-owner-${crypto.randomUUID().slice(0, 6)}`;
    const moduleIdAdmin = `mod-s3-admin-${crypto.randomUUID().slice(0, 6)}`;

    const [prodA] = await sql`
      INSERT INTO public.platform_products (module_id, name, status)
      VALUES (${moduleIdOwner}, 'Stage 3 Product A', 'published')
      RETURNING id::text AS id
    `;
    const [prodB] = await sql`
      INSERT INTO public.platform_products (module_id, name, status)
      VALUES (${moduleIdAdmin}, 'Stage 3 Product B', 'published')
      RETURNING id::text AS id
    `;
    createdProductIds.push(prodA!.id, prodB!.id);

    await sql`
      INSERT INTO public.platform_administrators (user_id, role, status)
      VALUES
        (${superAdmin.id}::uuid, 'super_admin', 'active'),
        (${operator.id}::uuid, 'operator', 'active')
    `;

    const [org] = await sql`
      INSERT INTO public.organizations (name, slug, created_by)
      VALUES ('Stage 3 Org', ${`s3-org-${crypto.randomUUID().slice(0, 6)}`}, ${orgOwner.id}::uuid)
      RETURNING id::text AS id
    `;
    createdOrgIds.push(org!.id);

    await sql`
      INSERT INTO public.organization_memberships (organization_id, user_id, role)
      VALUES
        (${org!.id}::uuid, ${orgOwner.id}::uuid, 'owner'),
        (${org!.id}::uuid, ${orgAdmin.id}::uuid, 'admin'),
        (${org!.id}::uuid, ${orgMember.id}::uuid, 'member')
    `;

    // Verify PostgreSQL EXECUTE ACLs on Stage 3 functions
    const [privs] = await sql`
      SELECT
        has_function_privilege(
          'anon',
          'public.create_organization_subscription(uuid,uuid,uuid,uuid,public.subscription_status,timestamptz,timestamptz,timestamptz,jsonb)',
          'EXECUTE'
        ) AS anon_can_exec_create_sub,
        has_function_privilege(
          'authenticated',
          'public.create_organization_subscription(uuid,uuid,uuid,uuid,public.subscription_status,timestamptz,timestamptz,timestamptz,jsonb)',
          'EXECUTE'
        ) AS auth_can_exec_create_sub,
        has_function_privilege(
          'anon',
          'public.admin_update_draft_product_plan_price(uuid,public.billing_interval,text,bigint,timestamptz,timestamptz)',
          'EXECUTE'
        ) AS anon_can_exec_update_draft_price
    `;
    expect(privs).toEqual({
      anon_can_exec_create_sub: false,
      auth_can_exec_create_sub: true,
      anon_can_exec_update_draft_price: false,
    });

    // Setup published plans & draft prices via super_admin
    const planA = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: prodA!.id,
      p_code: "growth",
      p_name: "Growth Plan",
      p_display_order: 1,
    });
    expect(planA.error).toBeNull();
    const pubPlanA = await superAdmin.client.rpc("admin_transition_product_plan_status", {
      p_plan_id: planA.data!.id,
      p_target_status: "published",
    });
    expect(pubPlanA.error).toBeNull();

    const planB = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: prodB!.id,
      p_code: "enterprise",
      p_name: "Enterprise Plan",
      p_display_order: 2,
    });
    expect(planB.error).toBeNull();
    const pubPlanB = await superAdmin.client.rpc("admin_transition_product_plan_status", {
      p_plan_id: planB.data!.id,
      p_target_status: "published",
    });
    expect(pubPlanB.error).toBeNull();

    const draftPriceA = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: planA.data!.id,
      p_billing_interval: "monthly",
      p_currency: "USD",
      p_unit_amount_minor: 4900,
    });
    expect(draftPriceA.error).toBeNull();

    // Operator and customer cannot call admin_update_draft_product_plan_price
    const opEditDenied = await operator.client.rpc("admin_update_draft_product_plan_price", {
      p_price_id: draftPriceA.data!.id,
      p_billing_interval: "annual",
      p_currency: "CAD",
      p_unit_amount_minor: 49900,
    });
    expect(opEditDenied.error).not.toBeNull();

    const memberEditDenied = await orgOwner.client.rpc("admin_update_draft_product_plan_price", {
      p_price_id: draftPriceA.data!.id,
      p_billing_interval: "annual",
      p_currency: "CAD",
      p_unit_amount_minor: 49900,
    });
    expect(memberEditDenied.error).not.toBeNull();

    // Invalid currency rejected on admin_update_draft_product_plan_price
    const badCurrEdit = await superAdmin.client.rpc("admin_update_draft_product_plan_price", {
      p_price_id: draftPriceA.data!.id,
      p_billing_interval: "annual",
      p_currency: "ZZZ",
      p_unit_amount_minor: 49900,
    });
    expect(badCurrEdit.error?.code).toBe("22023");

    // super_admin edits draft price successfully (normalizes '  cad ' -> 'CAD')
    const editedPriceA = await superAdmin.client.rpc("admin_update_draft_product_plan_price", {
      p_price_id: draftPriceA.data!.id,
      p_billing_interval: "annual",
      p_currency: "  cad ",
      p_unit_amount_minor: 49900,
    });
    expect(editedPriceA.error).toBeNull();
    expect(editedPriceA.data?.billing_interval).toBe("annual");
    expect(editedPriceA.data?.currency).toBe("CAD");
    expect(editedPriceA.data?.unit_amount_minor).toBe(49900);
    expect(editedPriceA.data?.status).toBe("draft");

    // Audit event recorded for plan_price.updated
    const [editAudit] = await sql`
      SELECT action, actor_user_id::text AS actor_user_id
      FROM public.platform_admin_audit_events
      WHERE target_id = ${draftPriceA.data!.id}
        AND action = 'plan_price.updated'
      ORDER BY created_at DESC
      LIMIT 1
    `;
    expect(editAudit).toEqual({
      action: "plan_price.updated",
      actor_user_id: superAdmin.id,
    });

    // Draft price cannot be used in public.create_organization_subscription before publishing
    const draftPriceSubAttempt = await orgOwner.client.rpc("create_organization_subscription", {
      p_organization_id: org!.id,
      p_product_id: prodA!.id,
      p_plan_id: planA.data!.id,
      p_plan_price_id: draftPriceA.data!.id,
      p_initial_status: "active",
    });
    expect(draftPriceSubAttempt.error).not.toBeNull();

    // Publish price A; once published, admin_update_draft_product_plan_price rejects edits!
    const pubPriceA = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: draftPriceA.data!.id,
    });
    expect(pubPriceA.error).toBeNull();

    const postPublishEdit = await superAdmin.client.rpc("admin_update_draft_product_plan_price", {
      p_price_id: draftPriceA.data!.id,
      p_billing_interval: "monthly",
      p_currency: "USD",
      p_unit_amount_minor: 1000,
    });
    expect(postPublishEdit.error).not.toBeNull();

    // Publish price B for Product B
    const draftPriceB = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: planB.data!.id,
      p_billing_interval: "monthly",
      p_currency: "EUR",
      p_unit_amount_minor: 12900,
    });
    expect(draftPriceB.error).toBeNull();
    const pubPriceB = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: draftPriceB.data!.id,
    });
    expect(pubPriceB.error).toBeNull();

    // Organization member & outsider cannot create subscription via public RPC
    const memberDenied = await orgMember.client.rpc("create_organization_subscription", {
      p_organization_id: org!.id,
      p_product_id: prodA!.id,
      p_plan_id: planA.data!.id,
      p_plan_price_id: pubPriceA.data!.id,
      p_initial_status: "active",
    });
    expect(memberDenied.error?.code).toBe("42501");

    const outsiderDenied = await outsider.client.rpc("create_organization_subscription", {
      p_organization_id: org!.id,
      p_product_id: prodA!.id,
      p_plan_id: planA.data!.id,
      p_plan_price_id: pubPriceA.data!.id,
      p_initial_status: "active",
    });
    expect(outsiderDenied.error?.code).toBe("42501");

    // Cross-product mismatch rejected cleanly
    const crossProduct = await orgOwner.client.rpc("create_organization_subscription", {
      p_organization_id: org!.id,
      p_product_id: prodA!.id,
      p_plan_id: planB.data!.id,
      p_plan_price_id: pubPriceB.data!.id,
      p_initial_status: "active",
    });
    expect(crossProduct.error).not.toBeNull();

    // Organization owner creates subscription on Product A -> authoritative snapshots + audit + no auto product access
    const ownerSub = await orgOwner.client.rpc("create_organization_subscription", {
      p_organization_id: org!.id,
      p_product_id: prodA!.id,
      p_plan_id: planA.data!.id,
      p_plan_price_id: pubPriceA.data!.id,
      p_initial_status: "active",
      p_metadata: { source: "stage3-db-test" },
    });
    expect(ownerSub.error).toBeNull();
    expect(ownerSub.data?.organization_id).toBe(org!.id);
    expect(ownerSub.data?.product_id).toBe(prodA!.id);
    expect(ownerSub.data?.plan_id).toBe(planA.data!.id);
    expect(ownerSub.data?.plan_price_id).toBe(pubPriceA.data!.id);
    expect(ownerSub.data?.plan_code_snapshot).toBe("growth");
    expect(ownerSub.data?.plan_name_snapshot).toBe("Growth Plan");
    expect(ownerSub.data?.billing_interval_snapshot).toBe("annual");
    expect(ownerSub.data?.currency_snapshot).toBe("CAD");
    expect(ownerSub.data?.unit_amount_minor_snapshot).toBe(49900);
    expect(ownerSub.data?.created_by).toBe(orgOwner.id);

    // Organization admin creates subscription on Product B
    const adminSub = await orgAdmin.client.rpc("create_organization_subscription", {
      p_organization_id: org!.id,
      p_product_id: prodB!.id,
      p_plan_id: planB.data!.id,
      p_plan_price_id: pubPriceB.data!.id,
      p_initial_status: "pending",
    });
    expect(adminSub.error).toBeNull();
    expect(adminSub.data?.currency_snapshot).toBe("EUR");
    expect(adminSub.data?.unit_amount_minor_snapshot).toBe(12900);
    expect(adminSub.data?.created_by).toBe(orgAdmin.id);

    // Verify organization_product_access was NEVER created automatically
    const accessRows = await sql`
      SELECT id FROM public.organization_product_access
      WHERE organization_id = ${org!.id}::uuid
    `;
    expect(accessRows).toHaveLength(0);

    // Verify event actor attribution matches organization_member + real user IDs
    const [ownerEvent] = await sql`
      SELECT actor_type::text AS actor_type, actor_user_id::text AS actor_user_id
      FROM public.organization_subscription_events
      WHERE subscription_id = ${ownerSub.data!.id}::uuid
    `;
    expect(ownerEvent).toEqual({
      actor_type: "organization_member",
      actor_user_id: orgOwner.id,
    });
  });

  it("enforces Stage 3 corrections: DB/TS ISO 4217 parity, partial draft plan updates, and pending default status", async () => {
    // 1. Exact DB <-> TypeScript ISO 4217 parity check
    const dbCurrencies = await sql`
      SELECT code, minor_units::int AS minor_units, is_active
      FROM public.iso_4217_currencies
      ORDER BY code
    `;

    const activeDbMap: Record<string, number> = {};
    const inactiveCodes: string[] = [];
    for (const row of dbCurrencies) {
      if (row.is_active) {
        activeDbMap[row.code] = row.minor_units;
      } else {
        inactiveCodes.push(row.code);
      }
    }

    expect(inactiveCodes.sort()).toEqual(["ANG", "BGN"]);
    expect(Object.keys(activeDbMap)).toHaveLength(153);
    expect(activeDbMap).toEqual(SUPPORTED_ISO_4217_CURRENCY_MINOR_UNITS);

    for (const code of [
      "AFN",
      "ALL",
      "IRR",
      "KPW",
      "LAK",
      "LBP",
      "MGA",
      "MMK",
      "RSD",
      "SOS",
      "SYP",
      "YER",
    ]) {
      expect(activeDbMap[code]).toBe(2);
    }

    // Verify no overload ambiguity on public.admin_update_draft_product_plan
    const planUpdateProcs = await sql`
      SELECT pg_get_function_identity_arguments(p.oid) AS args,
        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname = 'admin_update_draft_product_plan'
    `;
    expect(planUpdateProcs).toEqual([
      {
        args: "p_plan_id uuid, p_name text, p_description text, p_clear_description boolean, p_display_order integer",
        anon_exec: false,
        auth_exec: true,
      },
    ]);

    const superAdmin = await signUpTestUser(supabaseUrl, publishableKey, "s3c-superadmin");
    const operator = await signUpTestUser(supabaseUrl, publishableKey, "s3c-operator");
    const orgOwner = await signUpTestUser(supabaseUrl, publishableKey, "s3c-owner");
    createdUserIds.push(superAdmin.id, operator.id, orgOwner.id);

    const [prod] = await sql`
      INSERT INTO public.platform_products (module_id, name, status)
      VALUES (${`mod-s3c-${crypto.randomUUID().slice(0, 6)}`}, 'Stage 3 Corrections Product', 'published')
      RETURNING id::text AS id
    `;
    createdProductIds.push(prod!.id);

    await sql`
      INSERT INTO public.platform_administrators (user_id, role, status)
      VALUES
        (${superAdmin.id}::uuid, 'super_admin', 'active'),
        (${operator.id}::uuid, 'operator', 'active')
    `;

    const [org] = await sql`
      INSERT INTO public.organizations (name, slug, created_by)
      VALUES ('Stage 3C Org', ${`s3c-org-${crypto.randomUUID().slice(0, 6)}`}, ${orgOwner.id}::uuid)
      RETURNING id::text AS id
    `;
    createdOrgIds.push(org!.id);

    await sql`
      INSERT INTO public.organization_memberships (organization_id, user_id, role)
      VALUES (${org!.id}::uuid, ${orgOwner.id}::uuid, 'owner')
    `;

    // Retired codes ANG / BGN blocked by active currency check
    const draftPlan = await superAdmin.client.rpc("admin_create_product_plan", {
      p_product_id: prod!.id,
      p_code: "partial-test",
      p_name: "Starter",
      p_description: "Original description",
      p_display_order: 7,
    });
    expect(draftPlan.error).toBeNull();

    const retiredBgnPrice = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: draftPlan.data!.id,
      p_billing_interval: "monthly",
      p_currency: "BGN",
      p_unit_amount_minor: 1500,
    });
    expect(retiredBgnPrice.error?.code).toBe("22023");

    const afnPrice = await superAdmin.client.rpc("admin_create_product_plan_price", {
      p_plan_id: draftPlan.data!.id,
      p_billing_interval: "monthly",
      p_currency: "afn",
      p_unit_amount_minor: 12345,
    });
    expect(afnPrice.error).toBeNull();
    expect(afnPrice.data?.currency).toBe("AFN");

    // 2. Partial update semantics: omitted fields preserved atomically
    const opUpdateDenied = await operator.client.rpc("admin_update_draft_product_plan", {
      p_plan_id: draftPlan.data!.id,
      p_name: "Operator Hack",
    });
    expect(opUpdateDenied.error?.code).toBe("42501");

    const emptyPatch = await superAdmin.client.rpc("admin_update_draft_product_plan", {
      p_plan_id: draftPlan.data!.id,
    });
    expect(emptyPatch.error?.code).toBe("22023");

    const conflictPatch = await superAdmin.client.rpc("admin_update_draft_product_plan", {
      p_plan_id: draftPlan.data!.id,
      p_description: "keep?",
      p_clear_description: true,
    });
    expect(conflictPatch.error?.code).toBe("22023");

    const nameOnly = await superAdmin.client.rpc("admin_update_draft_product_plan", {
      p_plan_id: draftPlan.data!.id,
      p_name: "Starter v2",
    });
    expect(nameOnly.error).toBeNull();
    expect(nameOnly.data?.name).toBe("Starter v2");
    expect(nameOnly.data?.description).toBe("Original description");
    expect(nameOnly.data?.display_order).toBe(7);

    const descOnly = await superAdmin.client.rpc("admin_update_draft_product_plan", {
      p_plan_id: draftPlan.data!.id,
      p_description: "Updated description",
    });
    expect(descOnly.error).toBeNull();
    expect(descOnly.data?.name).toBe("Starter v2");
    expect(descOnly.data?.description).toBe("Updated description");
    expect(descOnly.data?.display_order).toBe(7);

    const orderOnly = await superAdmin.client.rpc("admin_update_draft_product_plan", {
      p_plan_id: draftPlan.data!.id,
      p_display_order: 15,
    });
    expect(orderOnly.error).toBeNull();
    expect(orderOnly.data?.name).toBe("Starter v2");
    expect(orderOnly.data?.description).toBe("Updated description");
    expect(orderOnly.data?.display_order).toBe(15);

    const clearedDesc = await superAdmin.client.rpc("admin_update_draft_product_plan", {
      p_plan_id: draftPlan.data!.id,
      p_clear_description: true,
    });
    expect(clearedDesc.error).toBeNull();
    expect(clearedDesc.data?.name).toBe("Starter v2");
    expect(clearedDesc.data?.description).toBeNull();
    expect(clearedDesc.data?.display_order).toBe(15);

    // Publish plan & price; verify published plan stays immutable against partial update
    const publishedPlan = await superAdmin.client.rpc("admin_transition_product_plan_status", {
      p_plan_id: draftPlan.data!.id,
      p_target_status: "published",
    });
    expect(publishedPlan.error).toBeNull();

    const postPublishPatch = await superAdmin.client.rpc("admin_update_draft_product_plan", {
      p_plan_id: draftPlan.data!.id,
      p_name: "Post Publish Mutation",
    });
    expect(postPublishPatch.error).not.toBeNull();

    const publishedPrice = await superAdmin.client.rpc("admin_publish_product_plan_price", {
      p_price_id: afnPrice.data!.id,
    });
    expect(publishedPrice.error).toBeNull();

    // 3. Omitted p_initial_status resolves to 'pending' in public.create_organization_subscription
    const defaultPendingSub = await orgOwner.client.rpc("create_organization_subscription", {
      p_organization_id: org!.id,
      p_product_id: prod!.id,
      p_plan_id: draftPlan.data!.id,
      p_plan_price_id: afnPrice.data!.id,
    });
    expect(defaultPendingSub.error).toBeNull();
    expect(defaultPendingSub.data?.status).toBe("pending");
    expect(defaultPendingSub.data?.currency_snapshot).toBe("AFN");
    expect(defaultPendingSub.data?.unit_amount_minor_snapshot).toBe(12345);
    expect(defaultPendingSub.data?.created_by).toBe(orgOwner.id);

    const accessRows = await sql`
      SELECT id FROM public.organization_product_access
      WHERE organization_id = ${org!.id}::uuid
    `;
    expect(accessRows).toHaveLength(0);
  });
});

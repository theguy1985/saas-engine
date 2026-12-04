import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthenticatedUser } from "@/lib/auth/server";
import { getPublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";
import {
  ALLOWED_SUBSCRIPTION_TRANSITIONS,
  type SubscriptionStatus,
} from "@/lib/subscriptions/domain";
import {
  getOrganizationSubscription,
  getOrganizationSubscriptions,
  getSubscriptionEvents,
  resolveCommercialSubscriptionEligibility,
} from "@/lib/subscriptions/server";
import type { Database } from "@/types/database.types";

const ENV_LOCAL_PATH = path.resolve(import.meta.dirname, "../../.env.local");
if (fs.existsSync(ENV_LOCAL_PATH)) {
  process.loadEnvFile(ENV_LOCAL_PATH);
}

interface TestUser {
  id: string;
  email: string;
  user: AuthenticatedUser;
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

async function signUpTestUser(
  url: string,
  publishableKey: string,
  label: string,
): Promise<TestUser> {
  const client = createStatelessClient(url, publishableKey);
  const suffix = crypto.randomUUID().slice(0, 8);
  const email = `sub-db-${label}-${suffix}@example.com`;
  const password = `TestPass!${crypto.randomUUID()}`;

  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { data: { display_name: `Sub User ${label}` } },
  });

  if (error || !data.user || !data.session) {
    throw new Error(`Failed to sign up ${label}: ${error?.message ?? "missing session"}`);
  }

  return {
    id: data.user.id,
    email,
    user: {
      id: data.user.id,
      email: data.user.email ?? email,
      emailConfirmedAt: data.user.email_confirmed_at ?? null,
    },
    client,
  };
}

describe("Milestone 04.1 — Subscription Domain Schema, RLS, History & Concurrency", () => {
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
        "Local Supabase environment variables and DATABASE_URL are required for subscription DB tests.",
      );
    }
    supabaseUrl = publicEnv.supabase.url;
    publishableKey = publicEnv.supabase.publishableKey;
    sql = postgres(serverEnv.databaseUrl, { max: 5 });

    // Clean any leftovers from prior interrupted runs of this suite.
    await sql`
      ALTER TABLE public.organization_subscription_events
      DISABLE TRIGGER organization_subscription_events_immutable
    `;
    await sql`
      DELETE FROM public.organization_subscription_events
      WHERE organization_id IN (SELECT id FROM public.organizations WHERE slug LIKE 'sub-db-org-%')
    `;
    await sql`
      ALTER TABLE public.organization_subscription_events
      ENABLE TRIGGER organization_subscription_events_immutable
    `;
    await sql`
      DELETE FROM public.organization_subscriptions
      WHERE organization_id IN (SELECT id FROM public.organizations WHERE slug LIKE 'sub-db-org-%')
    `;
    await sql`
      DELETE FROM public.platform_products
      WHERE module_id LIKE 'sub-db-prod-%'
        OR module_id = 'projects'
    `;
    await sql`DELETE FROM public.organizations WHERE slug LIKE 'sub-db-org-%'`;
    await sql`DELETE FROM auth.users WHERE email LIKE 'sub-db-%@example.com'`;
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
        await sql`
          DELETE FROM public.organizations
          WHERE id = ANY(${createdOrgIds}::uuid[])
        `;
      }
      if (createdProductIds.length > 0) {
        await sql`
          DELETE FROM public.platform_products
          WHERE id = ANY(${createdProductIds}::uuid[])
        `;
      }
      if (createdUserIds.length > 0) {
        await sql`DELETE FROM public.platform_administrators WHERE user_id = ANY(${createdUserIds}::uuid[])`;
        await sql`DELETE FROM auth.users WHERE id = ANY(${createdUserIds}::uuid[])`;
      }
    } finally {
      await sql.end();
    }
  });

  it("enforces RLS, zero client write privileges, FK retention, timestamp checks, and product eligibility", async () => {
    const [rlsState] = await sql`
      SELECT bool_and(c.relrowsecurity) AS all_rls_enabled
      FROM pg_class AS c
      JOIN pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname IN ('organization_subscriptions', 'organization_subscription_events')
    `;
    expect(rlsState?.all_rls_enabled).toBe(true);

    const ownerA = await signUpTestUser(supabaseUrl, publishableKey, "owner-a");
    createdUserIds.push(ownerA.id);

    const suffix = crypto.randomUUID().slice(0, 6);
    const { data: orgA } = await ownerA.client.rpc("create_organization", {
      org_name: `Sub DB Org A ${suffix}`,
      org_slug: `sub-db-org-a-${suffix}`,
    });
    createdOrgIds.push(orgA!.id);

    const [draftProd] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`sub-db-prod-draft-${suffix}`}, 'Draft Prod', 'Not published', 'draft')
      RETURNING id::text AS id
    `;
    const [pubProd] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`sub-db-prod-pub-${suffix}`}, 'Published Prod', 'Subscribable', 'published')
      RETURNING id::text AS id
    `;
    createdProductIds.push(draftProd!.id, pubProd!.id);

    // Anon fails closed on both subscription tables.
    const anonClient = createStatelessClient(supabaseUrl, publishableKey);
    const anonSubs = await anonClient.from("organization_subscriptions").select("*");
    expect(anonSubs.error?.code).toBe("42501");

    // Org owner cannot INSERT/UPDATE/DELETE directly on organization_subscriptions or events.
    const directSubInsert = await ownerA.client.from("organization_subscriptions").insert({
      organization_id: orgA!.id,
      product_id: pubProd!.id,
      status: "pending",
    });
    expect(directSubInsert.error?.code).toBe("42501");

    const fakeSubId = crypto.randomUUID();
    const directEventInsert = await ownerA.client.from("organization_subscription_events").insert({
      subscription_id: fakeSubId,
      organization_id: orgA!.id,
      event_type: "subscription.fake",
      actor_type: "organization_member",
    });
    expect(directEventInsert.error?.code).toBe("42501");

    // Cannot create subscription against draft/non-published catalog product.
    await expect(
      runWithAuthenticatedSession(
        sql,
        ownerA.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${orgA!.id}::uuid,
            ${draftProd!.id}::uuid,
            'pending'::public.subscription_status,
            NULL,
            'organization_member'::public.subscription_actor_type
          )
        `,
      ),
    ).rejects.toThrow(/published commercial catalog product/i);

    // Invalid timestamp constraints rejected directly by PostgreSQL CHECK constraints.
    await expect(
      sql`
        INSERT INTO public.organization_subscriptions (
          organization_id, product_id, status, started_at, ended_at
        )
        VALUES (
          ${orgA!.id}::uuid,
          ${pubProd!.id}::uuid,
          'expired'::public.subscription_status,
          '2026-12-10T00:00:00Z'::timestamptz,
          '2026-12-01T00:00:00Z'::timestamptz
        )
      `,
    ).rejects.toThrow(/org_sub_end_after_start/i);
  });

  it("enforces atomic lifecycle transitions, multiplicity, concurrency locking, append-only history, tenant isolation, and zero auto-access", async () => {
    const ownerA = await signUpTestUser(supabaseUrl, publishableKey, "multi-a");
    const memberA = await signUpTestUser(supabaseUrl, publishableKey, "member-a");
    const ownerB = await signUpTestUser(supabaseUrl, publishableKey, "multi-b");
    const adminUser = await signUpTestUser(supabaseUrl, publishableKey, "padmin");
    createdUserIds.push(ownerA.id, memberA.id, ownerB.id, adminUser.id);

    await sql`
      INSERT INTO public.platform_administrators (user_id, role, status)
      VALUES (${adminUser.id}::uuid, 'operator', 'active')
    `;

    const suffix = crypto.randomUUID().slice(0, 6);
    const { data: orgA } = await ownerA.client.rpc("create_organization", {
      org_name: `Sub Multi A ${suffix}`,
      org_slug: `sub-db-org-ma-${suffix}`,
    });
    const { data: orgB } = await ownerB.client.rpc("create_organization", {
      org_name: `Sub Multi B ${suffix}`,
      org_slug: `sub-db-org-mb-${suffix}`,
    });
    createdOrgIds.push(orgA!.id, orgB!.id);

    await sql`
      INSERT INTO public.organization_memberships (organization_id, user_id, role)
      VALUES (${orgA!.id}::uuid, ${memberA.id}::uuid, 'member')
    `;

    const [prod1] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`sub-db-prod-one-${suffix}`}, 'Product One', 'First product', 'published')
      RETURNING id::text AS id
    `;
    const [prod2] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`sub-db-prod-two-${suffix}`}, 'Product Two', 'Second product', 'published')
      RETURNING id::text AS id
    `;
    createdProductIds.push(prod1!.id, prod2!.id);

    // Concurrent open subscription attempts for SAME (orgA, prod1): only ONE succeeds!
    const concurrentCreates = await Promise.allSettled([
      runWithAuthenticatedSession(
        sql,
        ownerA.id,
        (tx) => tx<Array<{ id: string }>>`
          SELECT id::text AS id FROM private.create_organization_subscription(
            ${orgA!.id}::uuid,
            ${prod1!.id}::uuid,
            'trialing'::public.subscription_status,
            NULL,
            'organization_member'::public.subscription_actor_type
          )
        `,
      ),
      runWithAuthenticatedSession(
        sql,
        ownerA.id,
        (tx) => tx<Array<{ id: string }>>`
          SELECT id::text AS id FROM private.create_organization_subscription(
            ${orgA!.id}::uuid,
            ${prod1!.id}::uuid,
            'trialing'::public.subscription_status,
            NULL,
            'organization_member'::public.subscription_actor_type
          )
        `,
      ),
    ]);

    const fulfilled = concurrentCreates.filter(
      (r): r is PromiseFulfilledResult<postgres.RowList<Array<{ id: string }>>> =>
        r.status === "fulfilled",
    );
    const rejected = concurrentCreates.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const sub1Id = fulfilled[0]!.value[0]!.id;

    // Org A CAN simultaneously subscribe to a DIFFERENT product (prod2).
    const [sub2Row] = await runWithAuthenticatedSession(
      sql,
      ownerA.id,
      (tx) => tx`
        SELECT id::text AS id FROM private.create_organization_subscription(
          ${orgA!.id}::uuid,
          ${prod2!.id}::uuid,
          'active'::public.subscription_status,
          NULL,
          'organization_member'::public.subscription_actor_type
        )
      `,
    );
    expect(sub2Row?.id).toBeTruthy();

    // Lifecycle transitions on sub1: trialing -> active -> past_due -> active -> schedule_cancel -> concurrent cancel vs suspend!
    await runWithAuthenticatedSession(
      sql,
      ownerA.id,
      (tx) => tx`
        SELECT * FROM private.transition_organization_subscription(
          ${sub1Id}::uuid, 'activate', NULL, 'organization_member'::public.subscription_actor_type
        )
      `,
    );
    await sql`
      SELECT * FROM private.transition_organization_subscription(
        ${sub1Id}::uuid, 'mark_past_due', NULL, 'system'::public.subscription_actor_type
      )
    `;
    await sql`
      SELECT * FROM private.transition_organization_subscription(
        ${sub1Id}::uuid, 'activate', NULL, 'system'::public.subscription_actor_type
      )
    `;
    await runWithAuthenticatedSession(
      sql,
      ownerA.id,
      (tx) => tx`
        SELECT * FROM private.transition_organization_subscription(
          ${sub1Id}::uuid, 'schedule_cancel', NULL, 'organization_member'::public.subscription_actor_type
        )
      `,
    );

    // Concurrent terminal cancel vs suspend on sub1: FOR UPDATE serializes cleanly -> one succeeds/terminates, the other fails cleanly.
    const concurrentTransitions = await Promise.allSettled([
      runWithAuthenticatedSession(
        sql,
        ownerA.id,
        (tx) => tx`
          SELECT status::text AS status FROM private.transition_organization_subscription(
            ${sub1Id}::uuid, 'cancel_immediately', NULL, 'organization_member'::public.subscription_actor_type
          )
        `,
      ),
      runWithAuthenticatedSession(
        sql,
        adminUser.id,
        (tx) => tx`
          SELECT status::text AS status FROM private.transition_organization_subscription(
            ${sub1Id}::uuid, 'suspend', NULL, 'platform_admin'::public.subscription_actor_type
          )
        `,
      ),
    ]);
    const transitionSuccesses = concurrentTransitions.filter((r) => r.status === "fulfilled");
    // Regardless of which ran first: if suspend ran first, cancel_immediately still transitions suspended -> canceled;
    // if cancel ran first, suspend hits terminal lock and fails! Either way final state MUST be 'canceled' and never corrupted!
    expect(transitionSuccesses.length).toBeGreaterThanOrEqual(1);
    const [finalSub1] = await sql`
      SELECT status::text AS status, canceled_at, ended_at
      FROM public.organization_subscriptions
      WHERE id = ${sub1Id}::uuid
    `;
    expect(finalSub1?.status).toBe("canceled");
    expect(finalSub1?.canceled_at).toBeTruthy();
    expect(finalSub1?.ended_at).toBeTruthy();

    // Terminal subscription cannot transition to active.
    await expect(
      sql`
        SELECT * FROM private.transition_organization_subscription(
          ${sub1Id}::uuid, 'activate', NULL, 'system'::public.subscription_actor_type
        )
      `,
    ).rejects.toThrow(/Terminal subscriptions cannot transition/i);

    // After sub1 is canceled, Org A CAN create a NEW historical subscription for prod1!
    const [newHistoricalSub] = await runWithAuthenticatedSession(
      sql,
      ownerA.id,
      (tx) => tx`
        SELECT id::text AS id, status::text AS status
        FROM private.create_organization_subscription(
          ${orgA!.id}::uuid,
          ${prod1!.id}::uuid,
          'active'::public.subscription_status,
          NULL,
          'organization_member'::public.subscription_actor_type
        )
      `,
    );
    expect(newHistoricalSub?.id).not.toBe(sub1Id);
    expect(newHistoricalSub?.status).toBe("active");

    // Subscriptions MUST NEVER auto-grant organization_product_access!
    const autoAccessRows = await sql`
      SELECT * FROM public.organization_product_access
      WHERE organization_id = ${orgA!.id}::uuid
    `;
    expect(autoAccessRows).toEqual([]);

    // FK ON DELETE RESTRICT protects commercial history on both platform_products and organizations.
    await expect(
      sql`DELETE FROM public.platform_products WHERE id = ${prod1!.id}::uuid`,
    ).rejects.toThrow(/violates foreign key/i);

    await expect(
      sql`DELETE FROM public.organizations WHERE id = ${orgA!.id}::uuid`,
    ).rejects.toThrow(/violates foreign key/i);

    // Events are strictly append-only (UPDATE & DELETE blocked).
    await expect(
      sql`
        UPDATE public.organization_subscription_events
        SET event_type = 'subscription.tampered'
        WHERE subscription_id = ${sub1Id}::uuid
      `,
    ).rejects.toThrow(/append-only/i);

    await expect(
      sql`
        DELETE FROM public.organization_subscription_events
        WHERE subscription_id = ${sub1Id}::uuid
      `,
    ).rejects.toThrow(/append-only/i);

    // Server integration checks & RLS tenant isolation:
    const subsForMemberA = await getOrganizationSubscriptions({
      organizationId: orgA!.id,
      supabase: memberA.client,
      user: memberA.user,
    });
    expect(subsForMemberA).toHaveLength(3); // canceled sub1 + new active sub1 + active sub2
    expect(subsForMemberA.every((s) => s.runtimeAccessStatus === null)).toBe(true);

    const singleSubA = await getOrganizationSubscription({
      organizationId: orgA!.id,
      subscriptionId: sub1Id,
      supabase: ownerA.client,
      user: ownerA.user,
    });
    expect(singleSubA?.status).toBe("canceled");

    const eventsForSub1 = await getSubscriptionEvents({
      organizationId: orgA!.id,
      subscriptionId: sub1Id,
      supabase: ownerA.client,
      user: ownerA.user,
    });
    expect(eventsForSub1.length).toBeGreaterThanOrEqual(5);
    expect(eventsForSub1.some((e) => e.eventType === "subscription.canceled")).toBe(true);

    // Cross-tenant isolation: Org B cannot read Org A subscriptions or events!
    const subsLeakB = await getOrganizationSubscriptions({
      organizationId: orgA!.id,
      supabase: ownerB.client,
      user: ownerB.user,
    });
    expect(subsLeakB).toEqual([]);

    const singleLeakB = await getOrganizationSubscription({
      organizationId: orgA!.id,
      subscriptionId: sub1Id,
      supabase: ownerB.client,
      user: ownerB.user,
    });
    expect(singleLeakB).toBeNull();

    const eventsLeakB = await getSubscriptionEvents({
      organizationId: orgA!.id,
      subscriptionId: sub1Id,
      supabase: ownerB.client,
      user: ownerB.user,
    });
    expect(eventsLeakB).toEqual([]);
  });

  it("enforces the complete 7x7 PostgreSQL transition matrix and strict same-status update rules", async () => {
    const owner = await signUpTestUser(supabaseUrl, publishableKey, "matrix-owner");
    createdUserIds.push(owner.id);

    const suffix = crypto.randomUUID().slice(0, 6);
    const { data: org } = await owner.client.rpc("create_organization", {
      org_name: `Matrix Org ${suffix}`,
      org_slug: `sub-db-org-mtx-${suffix}`,
    });
    createdOrgIds.push(org!.id);

    const [prod] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`sub-db-prod-mtx-${suffix}`}, 'Matrix Product', 'Transition matrix', 'published')
      RETURNING id::text AS id
    `;
    createdProductIds.push(prod!.id);

    const allStatuses: readonly SubscriptionStatus[] = [
      "pending",
      "trialing",
      "active",
      "past_due",
      "suspended",
      "canceled",
      "expired",
    ];

    async function insertRowInStatus(tx: postgres.TransactionSql, status: SubscriptionStatus) {
      const t0 = new Date(Date.now() - 172_800_000).toISOString();
      const t1 = new Date(Date.now() - 86_400_000).toISOString();
      const t2 = new Date(Date.now() + 86_400_000 * 14).toISOString();
      const nowIso = new Date().toISOString();

      const startedAt = status === "pending" ? null : t0;
      const trialStartsAt = status === "trialing" ? t0 : null;
      const trialEndsAt = status === "trialing" ? t2 : null;
      const periodStartsAt = status === "active" ? t1 : null;
      const periodEndsAt = status === "active" ? t2 : null;
      const cancelRequestedAt = status === "canceled" ? nowIso : null;
      const canceledAt = status === "canceled" ? nowIso : null;
      const endedAt = status === "canceled" || status === "expired" ? nowIso : null;

      const [row] = await tx<Array<{ id: string }>>`
        INSERT INTO public.organization_subscriptions (
          organization_id,
          product_id,
          status,
          started_at,
          trial_starts_at,
          trial_ends_at,
          current_period_starts_at,
          current_period_ends_at,
          cancel_at_period_end,
          cancel_requested_at,
          canceled_at,
          ended_at
        )
        VALUES (
          ${org!.id}::uuid,
          ${prod!.id}::uuid,
          ${status}::public.subscription_status,
          ${startedAt},
          ${trialStartsAt},
          ${trialEndsAt},
          ${periodStartsAt},
          ${periodEndsAt},
          false,
          ${cancelRequestedAt},
          ${canceledAt},
          ${endedAt}
        )
        RETURNING id::text AS id
      `;
      return row!.id;
    }

    async function attemptStatusUpdate(
      tx: postgres.TransactionSql,
      subId: string,
      toStatus: SubscriptionStatus,
    ) {
      const nowMs = Date.now();
      const tStart = new Date(nowMs - 86_400_000).toISOString();
      const tFuture = new Date(nowMs + 86_400_000 * 30).toISOString();
      const tEnd = new Date(nowMs + 1000).toISOString();

      if (toStatus === "pending") {
        await tx`
          UPDATE public.organization_subscriptions
          SET
            status = 'pending'::public.subscription_status,
            started_at = NULL,
            trial_starts_at = NULL,
            trial_ends_at = NULL,
            current_period_starts_at = NULL,
            current_period_ends_at = NULL,
            cancel_at_period_end = false,
            cancel_requested_at = NULL,
            canceled_at = NULL,
            ended_at = NULL
          WHERE id = ${subId}::uuid
        `;
      } else if (toStatus === "trialing") {
        await tx`
          UPDATE public.organization_subscriptions
          SET
            status = 'trialing'::public.subscription_status,
            started_at = COALESCE(started_at, ${tStart}),
            trial_starts_at = COALESCE(trial_starts_at, ${tStart}),
            trial_ends_at = ${tFuture},
            cancel_at_period_end = false,
            cancel_requested_at = NULL,
            canceled_at = NULL,
            ended_at = NULL
          WHERE id = ${subId}::uuid
        `;
      } else if (toStatus === "active") {
        await tx`
          UPDATE public.organization_subscriptions
          SET
            status = 'active'::public.subscription_status,
            started_at = COALESCE(started_at, ${tStart}),
            current_period_starts_at = ${tStart},
            current_period_ends_at = ${tFuture},
            cancel_at_period_end = false,
            cancel_requested_at = NULL,
            canceled_at = NULL,
            ended_at = NULL
          WHERE id = ${subId}::uuid
        `;
      } else if (toStatus === "past_due" || toStatus === "suspended") {
        await tx`
          UPDATE public.organization_subscriptions
          SET
            status = ${toStatus}::public.subscription_status,
            started_at = COALESCE(started_at, ${tStart}),
            cancel_at_period_end = false,
            cancel_requested_at = NULL,
            canceled_at = NULL,
            ended_at = NULL
          WHERE id = ${subId}::uuid
        `;
      } else if (toStatus === "canceled") {
        await tx`
          UPDATE public.organization_subscriptions
          SET
            status = 'canceled'::public.subscription_status,
            cancel_at_period_end = false,
            cancel_requested_at = COALESCE(cancel_requested_at, ${tEnd}),
            canceled_at = ${tEnd},
            ended_at = ${tEnd}
          WHERE id = ${subId}::uuid
        `;
      } else {
        await tx`
          UPDATE public.organization_subscriptions
          SET
            status = 'expired'::public.subscription_status,
            cancel_at_period_end = false,
            canceled_at = NULL,
            ended_at = ${tEnd}
          WHERE id = ${subId}::uuid
        `;
      }
    }

    for (const fromStatus of allStatuses) {
      for (const toStatus of allStatuses) {
        await expect(
          sql.begin(async (tx) => {
            const subId = await insertRowInStatus(tx, fromStatus);
            const expectedAllowed = ALLOWED_SUBSCRIPTION_TRANSITIONS[fromStatus].includes(toStatus);

            if (expectedAllowed) {
              await attemptStatusUpdate(tx, subId, toStatus);
            } else {
              await expect(
                tx.savepoint((sp) => attemptStatusUpdate(sp, subId, toStatus)),
              ).rejects.toThrow(
                /Invalid subscription transition|Terminal subscription status|Same-status updates|Arbitrary same-status updates/i,
              );
            }
            throw new Error("ROLLBACK_MATRIX_CASE");
          }),
        ).rejects.toThrow("ROLLBACK_MATRIX_CASE");
      }
    }

    // Same-status updates: only valid cancel_at_period_end toggle on trialing/active/past_due is allowed.
    for (const cancellableStatus of ["trialing", "active", "past_due"] as const) {
      await expect(
        sql.begin(async (tx) => {
          const subId = await insertRowInStatus(tx, cancellableStatus);

          // Arbitrary same-status update touching started_at rejected cleanly.
          await expect(
            tx.savepoint(
              (sp) => sp`
                UPDATE public.organization_subscriptions
                SET started_at = now() - interval '5 days'
                WHERE id = ${subId}::uuid
              `,
            ),
          ).rejects.toThrow(/Arbitrary same-status updates/i);

          // Valid schedule cancellation (without setting canceled_at).
          await tx`
            UPDATE public.organization_subscriptions
            SET cancel_at_period_end = true, cancel_requested_at = now()
            WHERE id = ${subId}::uuid
          `;

          // Duplicate scheduling rejected.
          await expect(
            tx.savepoint(
              (sp) => sp`
                UPDATE public.organization_subscriptions
                SET cancel_at_period_end = true, cancel_requested_at = now()
                WHERE id = ${subId}::uuid
              `,
            ),
          ).rejects.toThrow(/Arbitrary same-status updates/i);

          // Reverting while also changing unrelated started_at rejected.
          await expect(
            tx.savepoint(
              (sp) => sp`
                UPDATE public.organization_subscriptions
                SET
                  cancel_at_period_end = false,
                  cancel_requested_at = NULL,
                  started_at = now() - interval '10 days'
                WHERE id = ${subId}::uuid
              `,
            ),
          ).rejects.toThrow(/unrelated lifecycle timestamps/i);

          // Clean revert succeeds.
          await tx`
            UPDATE public.organization_subscriptions
            SET cancel_at_period_end = false, cancel_requested_at = NULL
            WHERE id = ${subId}::uuid
          `;

          throw new Error("ROLLBACK_SAME_STATUS_CASE");
        }),
      ).rejects.toThrow("ROLLBACK_SAME_STATUS_CASE");
    }

    // Same-status scheduling rejected on pending and suspended.
    for (const nonSchedulableStatus of ["pending", "suspended"] as const) {
      await expect(
        sql.begin(async (tx) => {
          const subId = await insertRowInStatus(tx, nonSchedulableStatus);
          await expect(
            tx.savepoint(
              (sp) => sp`
                UPDATE public.organization_subscriptions
                SET cancel_at_period_end = true, cancel_requested_at = now()
                WHERE id = ${subId}::uuid
              `,
            ),
          ).rejects.toThrow(/Same-status updates are not permitted/i);
          throw new Error("ROLLBACK_NON_SCHEDULABLE");
        }),
      ).rejects.toThrow("ROLLBACK_NON_SCHEDULABLE");
    }
  });

  it("separates cancel_requested_at from actual canceled_at across schedule, revert, finalize, and immediate cancel", async () => {
    const owner = await signUpTestUser(supabaseUrl, publishableKey, "cancel-owner");
    createdUserIds.push(owner.id);

    const suffix = crypto.randomUUID().slice(0, 6);
    const { data: org } = await owner.client.rpc("create_organization", {
      org_name: `Cancel Org ${suffix}`,
      org_slug: `sub-db-org-can-${suffix}`,
    });
    createdOrgIds.push(org!.id);

    const [prod] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`sub-db-prod-can-${suffix}`}, 'Cancel Product', 'Cancellation semantics', 'published')
      RETURNING id::text AS id
    `;
    createdProductIds.push(prod!.id);

    const [subScheduled] = await runWithAuthenticatedSession(
      sql,
      owner.id,
      (tx) => tx`
        SELECT id::text AS id FROM private.create_organization_subscription(
          ${org!.id}::uuid,
          ${prod!.id}::uuid,
          'active'::public.subscription_status,
          NULL,
          'organization_member'::public.subscription_actor_type
        )
      `,
    );

    // schedule_cancel sets cancel_requested_at and leaves canceled_at + ended_at NULL.
    const [afterSchedule] = await runWithAuthenticatedSession(
      sql,
      owner.id,
      (tx) => tx`
        SELECT status::text AS status, cancel_at_period_end, cancel_requested_at, canceled_at, ended_at
        FROM private.transition_organization_subscription(
          ${subScheduled!.id}::uuid,
          'schedule_cancel',
          NULL,
          'organization_member'::public.subscription_actor_type
        )
      `,
    );
    expect(afterSchedule?.status).toBe("active");
    expect(afterSchedule?.cancel_at_period_end).toBe(true);
    expect(afterSchedule?.cancel_requested_at).toBeTruthy();
    expect(afterSchedule?.canceled_at).toBeNull();
    expect(afterSchedule?.ended_at).toBeNull();

    // revert_cancel clears cancel_at_period_end and cancel_requested_at cleanly.
    const [afterRevert] = await runWithAuthenticatedSession(
      sql,
      owner.id,
      (tx) => tx`
        SELECT status::text AS status, cancel_at_period_end, cancel_requested_at, canceled_at, ended_at
        FROM private.transition_organization_subscription(
          ${subScheduled!.id}::uuid,
          'revert_cancel',
          NULL,
          'organization_member'::public.subscription_actor_type
        )
      `,
    );
    expect(afterRevert?.status).toBe("active");
    expect(afterRevert?.cancel_at_period_end).toBe(false);
    expect(afterRevert?.cancel_requested_at).toBeNull();
    expect(afterRevert?.canceled_at).toBeNull();

    // Re-schedule, pause briefly so PostgreSQL clock advances, then finalize_cancel:
    // finalize_cancel must preserve cancel_requested_at and record the later actual canceled_at!
    const [reScheduled] = await runWithAuthenticatedSession(
      sql,
      owner.id,
      (tx) => tx`
        SELECT cancel_requested_at
        FROM private.transition_organization_subscription(
          ${subScheduled!.id}::uuid,
          'schedule_cancel',
          NULL,
          'organization_member'::public.subscription_actor_type
        )
      `,
    );
    await new Promise((resolve) => setTimeout(resolve, 25));

    const [finalized] = await sql`
      SELECT status::text AS status, cancel_at_period_end, cancel_requested_at, canceled_at, ended_at
      FROM private.transition_organization_subscription(
        ${subScheduled!.id}::uuid,
        'finalize_cancel',
        NULL,
        'system'::public.subscription_actor_type
      )
    `;
    expect(finalized?.status).toBe("canceled");
    expect(finalized?.cancel_at_period_end).toBe(false);
    expect(new Date(finalized!.cancel_requested_at as string).getTime()).toBe(
      new Date(reScheduled!.cancel_requested_at as string).getTime(),
    );
    expect(new Date(finalized!.canceled_at as string).getTime()).toBeGreaterThan(
      new Date(finalized!.cancel_requested_at as string).getTime(),
    );
    expect(finalized?.ended_at).toBeTruthy();

    // Immediate cancellation on a fresh subscription records both request and actual cancellation consistently.
    const [subImmediate] = await runWithAuthenticatedSession(
      sql,
      owner.id,
      (tx) => tx`
        SELECT id::text AS id FROM private.create_organization_subscription(
          ${org!.id}::uuid,
          ${prod!.id}::uuid,
          'active'::public.subscription_status,
          NULL,
          'organization_member'::public.subscription_actor_type
        )
      `,
    );
    const [canceledImmediately] = await runWithAuthenticatedSession(
      sql,
      owner.id,
      (tx) => tx`
        SELECT status::text AS status, cancel_at_period_end, cancel_requested_at, canceled_at, ended_at
        FROM private.transition_organization_subscription(
          ${subImmediate!.id}::uuid,
          'cancel_immediately',
          NULL,
          'organization_member'::public.subscription_actor_type
        )
      `,
    );
    expect(canceledImmediately?.status).toBe("canceled");
    expect(canceledImmediately?.cancel_at_period_end).toBe(false);
    expect(canceledImmediately?.cancel_requested_at).toBeTruthy();
    expect(canceledImmediately?.canceled_at).toBeTruthy();
    expect(new Date(canceledImmediately!.canceled_at as string).getTime()).toBe(
      new Date(canceledImmediately!.cancel_requested_at as string).getTime(),
    );
    expect(new Date(canceledImmediately!.ended_at as string).getTime()).toBe(
      new Date(canceledImmediately!.canceled_at as string).getTime(),
    );

    // Server read query maps cancelRequestedAt and canceledAt cleanly.
    const loaded = await getOrganizationSubscription({
      organizationId: org!.id,
      subscriptionId: subScheduled!.id,
      supabase: owner.client,
      user: owner.user,
    });
    expect(loaded?.cancelRequestedAt).toBeTruthy();
    expect(loaded?.canceledAt).toBeTruthy();
  });

  it("enforces actor attribution, DB metadata safety, private execution boundaries, and product eligibility", async () => {
    const owner = await signUpTestUser(supabaseUrl, publishableKey, "sec-owner");
    const regularMember = await signUpTestUser(supabaseUrl, publishableKey, "sec-member");
    const outsider = await signUpTestUser(supabaseUrl, publishableKey, "sec-outsider");
    const activeAdmin = await signUpTestUser(supabaseUrl, publishableKey, "sec-active-admin");
    const revokedAdmin = await signUpTestUser(supabaseUrl, publishableKey, "sec-revoked-admin");
    createdUserIds.push(owner.id, regularMember.id, outsider.id, activeAdmin.id, revokedAdmin.id);

    const suffix = crypto.randomUUID().slice(0, 6);
    const { data: org } = await owner.client.rpc("create_organization", {
      org_name: `Sec Org ${suffix}`,
      org_slug: `sub-db-org-sec-${suffix}`,
    });
    createdOrgIds.push(org!.id);

    await sql`
      INSERT INTO public.organization_memberships (organization_id, user_id, role)
      VALUES (${org!.id}::uuid, ${regularMember.id}::uuid, 'member')
    `;
    await sql`
      INSERT INTO public.platform_administrators (user_id, role, status, revoked_at)
      VALUES
        (${activeAdmin.id}::uuid, 'operator', 'active', NULL),
        (${revokedAdmin.id}::uuid, 'operator', 'revoked', now())
    `;

    const [pubProd] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`sub-db-prod-sec-${suffix}`}, 'Security Product', 'Uninstalled module check', 'published')
      RETURNING id::text AS id
    `;
    const [projectsCatalogRow] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES ('projects', 'Internal Projects Row', 'Should never be subscribable', 'published')
      RETURNING id::text AS id
    `;
    const [pubProd2] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`sub-db-prod-sec2-${suffix}`}, 'Security Product 2', 'Additional module', 'published')
      RETURNING id::text AS id
    `;
    const [pubProd3] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${`sub-db-prod-sec3-${suffix}`}, 'Security Product 3', 'System actor module', 'published')
      RETURNING id::text AS id
    `;
    createdProductIds.push(pubProd!.id, pubProd2!.id, pubProd3!.id, projectsCatalogRow!.id);

    // 1. Execute grants and role access for EVERY subscription lifecycle function.
    const lifecycleSignatures = [
      "private.create_organization_subscription(uuid, uuid, public.subscription_status, uuid, public.subscription_actor_type, timestamptz, timestamptz, timestamptz, jsonb, uuid, uuid)",
      "private.transition_organization_subscription(uuid, text, uuid, public.subscription_actor_type, timestamptz, timestamptz, timestamptz, jsonb)",
      "private.resolve_and_verify_subscription_actor(uuid, uuid, public.subscription_actor_type)",
      "private.is_valid_subscription_event_metadata(jsonb)",
      "private.guard_organization_subscription_changes()",
      "private.verify_subscription_event_parent()",
      "private.block_subscription_event_mutation()",
    ];
    for (const sig of lifecycleSignatures) {
      const [privRow] = await sql`
        SELECT
          has_function_privilege('anon', ${sig}, 'EXECUTE') AS can_anon,
          has_function_privilege('authenticated', ${sig}, 'EXECUTE') AS can_auth,
          has_function_privilege('service_role', ${sig}, 'EXECUTE') AS can_service,
          has_function_privilege('postgres', ${sig}, 'EXECUTE') AS can_postgres
      `;
      expect(privRow?.can_anon).toBe(false);
      expect(privRow?.can_auth).toBe(false);
      expect(privRow?.can_service).toBe(false);
      expect(privRow?.can_postgres).toBe(true);
    }

    // Authenticated and anon database roles are denied direct EXECUTE on private lifecycle functions.
    await expect(
      sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE authenticated`;
        await tx`
          SELECT * FROM private.create_organization_subscription(
            ${org!.id}::uuid, ${pubProd!.id}::uuid, 'pending'::public.subscription_status,
            NULL, 'organization_member'::public.subscription_actor_type
          )
        `;
      }),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE anon`;
        await tx`
          SELECT * FROM private.transition_organization_subscription(
            ${crypto.randomUUID()}::uuid, 'activate', NULL, 'system'::public.subscription_actor_type
          )
        `;
      }),
    ).rejects.toThrow(/permission denied/i);

    // 2. auth.uid() IS NULL with a forged active platform-admin ID MUST BE REJECTED.
    await expect(
      sql`
        SELECT * FROM private.create_organization_subscription(
          ${org!.id}::uuid, ${pubProd!.id}::uuid, 'pending'::public.subscription_status,
          ${activeAdmin.id}::uuid, 'platform_admin'::public.subscription_actor_type
        )
      `,
    ).rejects.toThrow(/authenticated session identity/i);

    // 3. auth.uid() IS NULL with a forged organization owner/admin ID MUST BE REJECTED.
    await expect(
      sql`
        SELECT * FROM private.create_organization_subscription(
          ${org!.id}::uuid, ${pubProd!.id}::uuid, 'pending'::public.subscription_status,
          ${owner.id}::uuid, 'organization_member'::public.subscription_actor_type
        )
      `,
    ).rejects.toThrow(/authenticated session identity/i);

    // Possession of service_role claim does not bypass human actor verification either.
    await expect(
      sql.begin(async (tx) => {
        await tx`
          SELECT
            set_config('request.jwt.claim.sub', ${activeAdmin.id}, true),
            set_config('request.jwt.claim.role', 'service_role', true)
        `;
        await tx`
          SELECT * FROM private.create_organization_subscription(
            ${org!.id}::uuid, ${pubProd!.id}::uuid, 'pending'::public.subscription_status,
            ${activeAdmin.id}::uuid, 'platform_admin'::public.subscription_actor_type
          )
        `;
      }),
    ).rejects.toThrow(/authenticated session identity and role/i);

    // 4. System actor with a non-null actor ID MUST BE REJECTED, and authenticated user cannot claim 'system'.
    await expect(
      sql`
        SELECT * FROM private.create_organization_subscription(
          ${org!.id}::uuid, ${pubProd!.id}::uuid, 'pending'::public.subscription_status,
          ${owner.id}::uuid, 'system'::public.subscription_actor_type
        )
      `,
    ).rejects.toThrow(/System subscription actions must not attribute a user/i);

    await expect(
      runWithAuthenticatedSession(
        sql,
        owner.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${org!.id}::uuid, ${pubProd!.id}::uuid, 'pending'::public.subscription_status,
            NULL, 'system'::public.subscription_actor_type
          )
        `,
      ),
    ).rejects.toThrow(/cannot assert system actor/i);

    // 5. Authenticated user attempting to claim another actor MUST BE REJECTED.
    await expect(
      runWithAuthenticatedSession(
        sql,
        owner.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${org!.id}::uuid, ${pubProd!.id}::uuid, 'pending'::public.subscription_status,
            ${outsider.id}::uuid, 'organization_member'::public.subscription_actor_type
          )
        `,
      ),
    ).rejects.toThrow(/Actor identity mismatch/i);

    // Regular org member and non-member outsider are rejected even with valid authenticated session.
    await expect(
      runWithAuthenticatedSession(
        sql,
        regularMember.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${org!.id}::uuid, ${pubProd!.id}::uuid, 'pending'::public.subscription_status,
            NULL, 'organization_member'::public.subscription_actor_type
          )
        `,
      ),
    ).rejects.toThrow(/lacks organization owner or admin authority/i);

    await expect(
      runWithAuthenticatedSession(
        sql,
        outsider.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${org!.id}::uuid, ${pubProd!.id}::uuid, 'pending'::public.subscription_status,
            NULL, 'organization_member'::public.subscription_actor_type
          )
        `,
      ),
    ).rejects.toThrow(/lacks organization owner or admin authority/i);

    // Revoked platform admin is rejected even with valid authenticated session.
    await expect(
      runWithAuthenticatedSession(
        sql,
        revokedAdmin.id,
        (tx) => tx`
          SELECT * FROM private.create_organization_subscription(
            ${org!.id}::uuid, ${pubProd!.id}::uuid, 'pending'::public.subscription_status,
            NULL, 'platform_admin'::public.subscription_actor_type
          )
        `,
      ),
    ).rejects.toThrow(/not an active platform administrator/i);

    // 6. Valid authenticated organization administrator succeeds & records verified identity in created_by and event.
    const [orgAdminSub] = await runWithAuthenticatedSession(
      sql,
      owner.id,
      (tx) => tx`
        SELECT id::text AS id, created_by::text AS created_by
        FROM private.create_organization_subscription(
          ${org!.id}::uuid,
          ${pubProd2!.id}::uuid,
          'pending'::public.subscription_status,
          NULL,
          'organization_member'::public.subscription_actor_type,
          NULL,
          NULL,
          NULL,
          ${sql.json({ source: "org_owner_auth_session" })}::jsonb
        )
      `,
    );
    expect(orgAdminSub?.created_by).toBe(owner.id);
    const [orgAdminEvent] = await sql`
      SELECT actor_user_id::text AS actor_user_id, actor_type::text AS actor_type
      FROM public.organization_subscription_events
      WHERE subscription_id = ${orgAdminSub!.id}::uuid
    `;
    expect(orgAdminEvent).toEqual({
      actor_user_id: owner.id,
      actor_type: "organization_member",
    });

    // 7. Valid authenticated platform administrator succeeds & records verified identity in created_by and event.
    const [validSub] = await runWithAuthenticatedSession(
      sql,
      activeAdmin.id,
      (tx) => tx`
        SELECT id::text AS id, created_by::text AS created_by
        FROM private.create_organization_subscription(
          ${org!.id}::uuid,
          ${pubProd!.id}::uuid,
          'pending'::public.subscription_status,
          NULL,
          'platform_admin'::public.subscription_actor_type,
          NULL,
          NULL,
          NULL,
          ${sql.json({ source: "db_security_test", count: 1 })}::jsonb
        )
      `,
    );
    expect(validSub?.id).toBeTruthy();
    expect(validSub?.created_by).toBe(activeAdmin.id);
    const [platformAdminEvent] = await sql`
      SELECT actor_user_id::text AS actor_user_id, actor_type::text AS actor_type
      FROM public.organization_subscription_events
      WHERE subscription_id = ${validSub!.id}::uuid
    `;
    expect(platformAdminEvent).toEqual({
      actor_user_id: activeAdmin.id,
      actor_type: "platform_admin",
    });

    // 8. Legitimate system-initiated operation succeeds with NULL created_by and NULL actor_user_id.
    const [systemSub] = await sql`
      SELECT id::text AS id, created_by::text AS created_by
      FROM private.create_organization_subscription(
        ${org!.id}::uuid,
        ${pubProd3!.id}::uuid,
        'trialing'::public.subscription_status,
        NULL,
        'system'::public.subscription_actor_type
      )
    `;
    expect(systemSub?.created_by).toBeNull();
    const [systemEvent] = await sql`
      SELECT actor_user_id::text AS actor_user_id, actor_type::text AS actor_type
      FROM public.organization_subscription_events
      WHERE subscription_id = ${systemSub!.id}::uuid
    `;
    expect(systemEvent).toEqual({
      actor_user_id: null,
      actor_type: "system",
    });

    // 9. DB rejects sensitive keys (including punctuation variants) & malformed metadata shapes.
    for (const badMeta of [
      { access_token: "secret-val" },
      { "access-token": "secret-val" },
      { "api-key": "k_test_123" },
      { "X-Api-Key": "k_test_123" },
      { "service-role": "sr_val" },
      { "service-role-key": "sr_key" },
      { "private.key": "pk_val" },
      { user_password_hash: "abc" },
      { "user-email": "pii@example.com" },
      { email: "pii@example.com" },
      { nested: { inner: "not-allowed" } },
    ]) {
      await expect(
        runWithAuthenticatedSession(
          sql,
          activeAdmin.id,
          (tx) => tx`
            SELECT * FROM private.transition_organization_subscription(
              ${validSub!.id}::uuid,
              'activate',
              NULL,
              'platform_admin'::public.subscription_actor_type,
              NULL,
              NULL,
              NULL,
              ${sql.json(badMeta)}::jsonb
            )
          `,
        ),
      ).rejects.toThrow(/metadata failed shape, size, or sensitive-key validation/i);
    }

    await expect(
      sql`
        INSERT INTO public.organization_subscription_events (
          subscription_id,
          organization_id,
          event_type,
          actor_user_id,
          actor_type,
          metadata
        )
        VALUES (
          ${validSub!.id}::uuid,
          ${org!.id}::uuid,
          'subscription.test',
          NULL,
          'system'::public.subscription_actor_type,
          ${sql.json({ "stripe-secret-key": "sk_test_123" })}::jsonb
        )
      `,
    ).rejects.toThrow(/org_sub_event_metadata_valid/i);

    await expect(
      sql`
        INSERT INTO public.organization_subscription_events (
          subscription_id,
          organization_id,
          event_type,
          actor_user_id,
          actor_type,
          metadata
        )
        VALUES (
          ${validSub!.id}::uuid,
          ${org!.id}::uuid,
          'subscription.test',
          NULL,
          'system'::public.subscription_actor_type,
          ${sql.json({ "api-key": "k_123" })}::jsonb
        )
      `,
    ).rejects.toThrow(/org_sub_event_metadata_valid/i);

    // 4. DB baseline safeguard rejects internal 'projects' module, while app resolver checks static registry.
    await expect(
      sql`
        SELECT * FROM private.create_organization_subscription(
          ${org!.id}::uuid,
          ${projectsCatalogRow!.id}::uuid,
          'pending'::public.subscription_status,
          NULL,
          'system'::public.subscription_actor_type
        )
      `,
    ).rejects.toThrow(/Internal modules cannot hold commercial subscriptions/i);

    const projectsEligibility = await resolveCommercialSubscriptionEligibility({
      productId: projectsCatalogRow!.id,
      supabase: owner.client,
      user: owner.user,
    });
    expect(projectsEligibility).toMatchObject({
      eligible: false,
      reason: "internal_module_not_subscribable",
    });

    const missingModuleEligibility = await resolveCommercialSubscriptionEligibility({
      productId: pubProd!.id,
      supabase: owner.client,
      user: owner.user,
    });
    expect(missingModuleEligibility).toMatchObject({
      eligible: false,
      reason: "module_not_installed",
    });
  });
});

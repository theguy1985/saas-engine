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
  getAuthorizedProductNavigation,
  getPlatformAdminContext,
  resolveProductAccess,
} from "@/lib/platform/contracts.server";
import { parseAuditFilterParams } from "@/lib/platform/operations";
import {
  getPlatformOperationalHealth,
  getPlatformRegistryDiagnostics,
  queryPlatformAuditEvents,
} from "@/lib/platform/operations.server";
import { createProductRegistry } from "@/lib/platform/modules";
import { commercialFixtureModuleManifest } from "@/modules/fixtures/commercial-fixture.manifest";
import { projectsModuleManifest } from "@/modules/projects/manifest";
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

async function signUpVerifiedTestUser(
  url: string,
  publishableKey: string,
  sql: postgres.Sql,
  label: string,
): Promise<TestUser> {
  const client = createStatelessClient(url, publishableKey);
  const suffix = crypto.randomUUID().slice(0, 8);
  const email = `platform-admin-db-${label}-${suffix}@example.com`;
  const password = `TestPass!${crypto.randomUUID()}`;

  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { data: { display_name: `Admin Test ${label}` } },
  });

  if (error || !data.user || !data.session) {
    throw new Error(`Failed to sign up ${label}: ${error?.message ?? "missing session"}`);
  }

  // Ensure email_confirmed_at is set on the auth user when local config disables email confirmation prompts.
  await sql`
    UPDATE auth.users
    SET email_confirmed_at = COALESCE(email_confirmed_at, now())
    WHERE id = ${data.user.id}::uuid
  `;

  return {
    id: data.user.id,
    email,
    user: {
      id: data.user.id,
      email: data.user.email ?? email,
      emailConfirmedAt: new Date().toISOString(),
    },
    client,
  };
}

describe("Milestone 03.4 — Platform Administration, Scoped RPCs & Audit Trail", () => {
  let sql: postgres.Sql;
  let supabaseUrl: string;
  let publishableKey: string;
  const createdUserIds: string[] = [];
  const createdOrgIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdAdminIds: string[] = [];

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
        "Local Supabase environment variables and DATABASE_URL are required for platform admin DB tests.",
      );
    }
    supabaseUrl = publicEnv.supabase.url;
    publishableKey = publicEnv.supabase.publishableKey;
    sql = postgres(serverEnv.databaseUrl, { max: 5 });

    // Remove any leftover records from prior interrupted runs of this suite.
    await sql`
      ALTER TABLE public.platform_admin_audit_events
      DISABLE TRIGGER platform_admin_audit_events_immutable
    `;
    await sql`
      DELETE FROM public.platform_admin_audit_events
      WHERE actor_user_id IN (SELECT id FROM auth.users WHERE email LIKE 'platform-admin-db-%@example.com')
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
      WHERE user_id IN (SELECT id FROM auth.users WHERE email LIKE 'platform-admin-db-%@example.com')
    `;
    await sql`
      ALTER TABLE public.platform_administrators
      ENABLE TRIGGER platform_administrators_guard_changes
    `;
    await sql`
      DELETE FROM public.organization_product_access
      WHERE product_id IN (SELECT id FROM public.platform_products WHERE module_id LIKE 'admin-commercial-%')
    `;
    await sql`
      DELETE FROM public.platform_products WHERE module_id LIKE 'admin-commercial-%'
    `;
    await sql`
      DELETE FROM public.organizations
      WHERE created_by IN (SELECT id FROM auth.users WHERE email LIKE 'platform-admin-db-%@example.com')
    `;
    await sql`DELETE FROM auth.users WHERE email LIKE 'platform-admin-db-%@example.com'`;
  });

  afterAll(async () => {
    try {
      if (createdProductIds.length > 0) {
        await sql`DELETE FROM public.organization_product_access WHERE product_id = ANY(${createdProductIds}::uuid[])`;
        await sql`DELETE FROM public.platform_products WHERE id = ANY(${createdProductIds}::uuid[])`;
      }
      if (createdOrgIds.length > 0) {
        await sql`DELETE FROM public.organization_product_access WHERE organization_id = ANY(${createdOrgIds}::uuid[])`;
        await sql`DELETE FROM public.organizations WHERE id = ANY(${createdOrgIds}::uuid[])`;
      }
      if (createdAdminIds.length > 0 || createdUserIds.length > 0) {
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

        // Remove test administrators safely using the real migration trigger name.
        await sql`
          ALTER TABLE public.platform_administrators
          DISABLE TRIGGER platform_administrators_guard_changes
        `;
        await sql`
          DELETE FROM public.platform_administrators
          WHERE user_id = ANY(${createdUserIds}::uuid[])
        `;
        await sql`
          ALTER TABLE public.platform_administrators
          ENABLE TRIGGER platform_administrators_guard_changes
        `;
      }
      if (createdUserIds.length > 0) {
        await sql`DELETE FROM auth.users WHERE id = ANY(${createdUserIds}::uuid[])`;
      }
    } finally {
      await sql.end();
    }
  });

  it("enforces fail-closed schema privileges, RLS, and customer non-admin boundaries", async () => {
    const [rlsState] = await sql`
      SELECT bool_and(c.relrowsecurity) AS all_rls_enabled
      FROM pg_class AS c
      JOIN pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname IN ('platform_administrators', 'platform_admin_audit_events')
    `;
    expect(rlsState?.all_rls_enabled).toBe(true);

    const customerOwner = await signUpVerifiedTestUser(
      supabaseUrl,
      publishableKey,
      sql,
      "customer-owner",
    );
    createdUserIds.push(customerOwner.id);

    const { data: orgRow, error: orgError } = await customerOwner.client.rpc(
      "create_organization",
      {
        org_name: "Customer Non-Admin Org",
        org_slug: `customer-non-admin-${crypto.randomUUID().slice(0, 6)}`,
      },
    );
    expect(orgError).toBeNull();
    expect(orgRow?.id).toBeTruthy();
    createdOrgIds.push(orgRow!.id);

    const ctx = await getPlatformAdminContext({
      supabase: customerOwner.client,
      user: customerOwner.user,
    });
    expect(ctx).toEqual({
      isPlatformAdmin: false,
      adminId: null,
      userId: customerOwner.id,
      adminRole: null,
      status: null,
    });

    // Anon cannot query platform_administrators at all (table privilege + RLS fail closed).
    const anonClient = createStatelessClient(supabaseUrl, publishableKey);
    const anonAdmins = await anonClient.from("platform_administrators").select("*");
    expect(anonAdmins.error?.code).toBe("42501");

    const ownerGrantAttempt = await customerOwner.client.from("platform_administrators").insert({
      user_id: customerOwner.id,
      role: "super_admin",
      status: "active",
    });
    expect(ownerGrantAttempt.error).toBeTruthy();

    const ownerListAdminsRpc = await customerOwner.client.rpc("admin_list_administrators");
    expect(ownerListAdminsRpc.error?.code).toBe("42501");

    const ownerListProductsRpc = await customerOwner.client.rpc("admin_list_platform_products");
    expect(ownerListProductsRpc.error?.code).toBe("42501");

    const ownerAuditRead = await customerOwner.client
      .from("platform_admin_audit_events")
      .select("*");
    expect(ownerAuditRead.error).toBeNull();
    expect(ownerAuditRead.data).toEqual([]);

    const anonAccessSummary = await anonClient.rpc("admin_get_product_access_summary");
    expect(anonAccessSummary.error?.code).toBe("42501");

    const ownerAccessSummary = await customerOwner.client.rpc("admin_get_product_access_summary");
    expect(ownerAccessSummary.error?.code).toBe("42501");

    const ownerAuditActors = await customerOwner.client.rpc("admin_list_audit_actors");
    expect(ownerAuditActors.error?.code).toBe("42501");
  });

  it("supports idempotent SQL bootstrap, rejects revoked admins, and enforces super_admin vs operator separation", async () => {
    const primaryAdmin = await signUpVerifiedTestUser(
      supabaseUrl,
      publishableKey,
      sql,
      "super-admin",
    );
    const secondaryOperator = await signUpVerifiedTestUser(
      supabaseUrl,
      publishableKey,
      sql,
      "operator",
    );
    const customerTenantOwner = await signUpVerifiedTestUser(
      supabaseUrl,
      publishableKey,
      sql,
      "tenant-owner",
    );
    createdUserIds.push(primaryAdmin.id, secondaryOperator.id, customerTenantOwner.id);

    const { data: tenantOrgRow, error: orgError } = await customerTenantOwner.client.rpc(
      "create_organization",
      {
        org_name: "Commercial Tenant Alpha",
        org_slug: `tenant-alpha-${crypto.randomUUID().slice(0, 6)}`,
      },
    );
    expect(orgError).toBeNull();
    const tenantOrgId = tenantOrgRow!.id;
    createdOrgIds.push(tenantOrgId);

    // 1. Bootstrap primary super_admin via private SQL routine (as server DATABASE_URL does).
    const firstBootstrap = await sql`
      SELECT outcome, administrator_id::text, user_id::text, role::text, status::text
      FROM private.bootstrap_platform_administrator(${primaryAdmin.id}::uuid)
    `;
    expect(firstBootstrap).toHaveLength(1);
    expect(firstBootstrap[0]).toMatchObject({
      outcome: "created",
      user_id: primaryAdmin.id,
      role: "super_admin",
      status: "active",
    });
    createdAdminIds.push(String(firstBootstrap[0]!.administrator_id));

    // Re-running bootstrap is idempotent.
    const secondBootstrap = await sql`
      SELECT outcome, administrator_id::text, role::text, status::text
      FROM private.bootstrap_platform_administrator(${primaryAdmin.id}::uuid)
    `;
    expect(secondBootstrap[0]).toMatchObject({
      outcome: "already_active",
      role: "super_admin",
      status: "active",
    });

    const primaryCtx = await getPlatformAdminContext({
      supabase: primaryAdmin.client,
      user: primaryAdmin.user,
    });
    expect(primaryCtx).toMatchObject({
      isPlatformAdmin: true,
      userId: primaryAdmin.id,
      adminRole: "super_admin",
      status: "active",
    });

    // 2. Super admin publishes a commercial catalog product isolated to this DB test run.
    const testModuleId = `admin-commercial-${crypto.randomUUID().slice(0, 6)}`;
    const testCommercialManifest = {
      ...commercialFixtureModuleManifest,
      id: testModuleId,
      baseRoute: `/${testModuleId}`,
      navigation: [
        {
          ...commercialFixtureModuleManifest.navigation[0]!,
          id: `${testModuleId}.overview`,
          href: `/${testModuleId}`,
        },
      ],
    };

    const { data: savedProduct, error: saveProductError } = await primaryAdmin.client.rpc(
      "admin_save_platform_product",
      {
        p_module_id: testModuleId,
        p_name: "Commercial Admin Test",
        p_description: "Managed via platform admin integration test",
        p_target_status: "published",
      },
    );
    expect(saveProductError).toBeNull();
    expect(savedProduct).toMatchObject({
      module_id: testModuleId,
      status: "published",
    });
    createdProductIds.push(savedProduct!.id);

    // 3. Super admin grants operator role to secondary user.
    const { data: grantedOperator, error: grantOpError } = await primaryAdmin.client.rpc(
      "admin_grant_platform_administrator",
      {
        target_email: secondaryOperator.email,
        target_role: "operator",
      },
    );
    expect(grantOpError).toBeNull();
    expect(grantedOperator).toMatchObject({
      user_id: secondaryOperator.id,
      role: "operator",
      status: "active",
    });
    createdAdminIds.push(grantedOperator!.id);

    // 4. Operator can list catalog/orgs, enable/suspend/revoke tenant product access, and read audit history,
    //    but CANNOT manage catalog products or platform administrators.
    const opCatalog = await secondaryOperator.client.rpc("admin_list_platform_products");
    expect(opCatalog.error).toBeNull();
    expect(opCatalog.data?.some((p) => p.id === savedProduct!.id)).toBe(true);

    const opCatalogMutation = await secondaryOperator.client.rpc("admin_save_platform_product", {
      p_module_id: testModuleId,
      p_name: "Commercial Admin Test Tampered",
      p_description: "Should fail",
      p_target_status: "retired",
    });
    expect(opCatalogMutation.error?.code).toBe("42501");

    const opListAdmins = await secondaryOperator.client.rpc("admin_list_administrators");
    expect(opListAdmins.error?.code).toBe("42501");

    const opGrantAdmin = await secondaryOperator.client.rpc("admin_grant_platform_administrator", {
      target_email: customerTenantOwner.email,
      target_role: "super_admin",
    });
    expect(opGrantAdmin.error?.code).toBe("42501");

    // Operator enables commercial product for Tenant Alpha.
    const enableRes = await secondaryOperator.client.rpc("admin_set_organization_product_access", {
      target_organization_id: tenantOrgId,
      target_product_id: savedProduct!.id,
      target_status: "enabled",
    });
    expect(enableRes.error).toBeNull();
    expect(enableRes.data?.status).toBe("enabled");

    // Tenant sees commercial product enabled while internal Projects stays intact and non-commercial.
    const registry = createProductRegistry([projectsModuleManifest, testCommercialManifest]);
    const tenantAccessEnabled = await resolveProductAccess({
      moduleId: testModuleId,
      organizationId: tenantOrgId,
      supabase: customerTenantOwner.client,
      user: customerTenantOwner.user,
      registry,
    });
    expect(tenantAccessEnabled.allowed).toBe(true);
    expect(tenantAccessEnabled.accessStatus).toBe("enabled");

    const navWhenEnabled = await getAuthorizedProductNavigation({
      activeOrganizationId: tenantOrgId,
      supabase: customerTenantOwner.client,
      user: customerTenantOwner.user,
      registry,
    });
    expect(navWhenEnabled.map((n) => n.moduleId)).toEqual(["projects", testModuleId]);

    // Operator suspends then revokes access; tenant immediately loses commercial access while keeping Projects.
    const suspendRes = await secondaryOperator.client.rpc("admin_set_organization_product_access", {
      target_organization_id: tenantOrgId,
      target_product_id: savedProduct!.id,
      target_status: "suspended",
    });
    expect(suspendRes.error).toBeNull();
    expect(suspendRes.data?.status).toBe("suspended");

    const navWhenSuspended = await getAuthorizedProductNavigation({
      activeOrganizationId: tenantOrgId,
      supabase: customerTenantOwner.client,
      user: customerTenantOwner.user,
      registry,
    });
    expect(navWhenSuspended.map((n) => n.moduleId)).toEqual(["projects"]);

    const revokeAccessRes = await secondaryOperator.client.rpc(
      "admin_set_organization_product_access",
      {
        target_organization_id: tenantOrgId,
        target_product_id: savedProduct!.id,
        target_status: "revoked",
      },
    );
    expect(revokeAccessRes.error).toBeNull();
    expect(revokeAccessRes.data?.status).toBe("revoked");

    // 5. Super admin revokes the operator -> operator loses platform admin privileges immediately AND cannot self-reactivate via bootstrap!
    const revokeOpRes = await primaryAdmin.client.rpc("admin_manage_platform_administrator", {
      target_admin_id: grantedOperator!.id,
      operation: "revoke",
    });
    expect(revokeOpRes.error).toBeNull();
    expect(revokeOpRes.data?.status).toBe("revoked");

    const revokedCtx = await getPlatformAdminContext({
      supabase: secondaryOperator.client,
      user: secondaryOperator.user,
    });
    expect(revokedCtx).toEqual({
      isPlatformAdmin: false,
      adminId: grantedOperator!.id,
      userId: secondaryOperator.id,
      adminRole: null,
      status: "revoked",
    });

    const revokedListProducts = await secondaryOperator.client.rpc("admin_list_platform_products");
    expect(revokedListProducts.error?.code).toBe("42501");

    await expect(
      sql`SELECT * FROM private.bootstrap_platform_administrator(${secondaryOperator.id}::uuid)`,
    ).rejects.toThrow(/revoked/i);

    // 6. Last active super_admin protection blocks revoking or demoting the only active super_admin.
    const revokeLastSuperRes = await primaryAdmin.client.rpc(
      "admin_manage_platform_administrator",
      {
        target_admin_id: String(firstBootstrap[0]!.administrator_id),
        operation: "revoke",
      },
    );
    expect(revokeLastSuperRes.error?.message).toMatch(/at least one active super_admin/i);

    const demoteLastSuperRes = await primaryAdmin.client.rpc(
      "admin_manage_platform_administrator",
      {
        target_admin_id: String(firstBootstrap[0]!.administrator_id),
        operation: "set_role",
        next_role: "operator",
      },
    );
    expect(demoteLastSuperRes.error?.message).toMatch(/at least one active super_admin/i);

    // 7. Audit events captured mutations accurately and are strictly append-only (UPDATE & DELETE blocked).
    const auditEventsRes = await primaryAdmin.client
      .from("platform_admin_audit_events")
      .select("action, target_type, metadata")
      .in("actor_user_id", [primaryAdmin.id, secondaryOperator.id]);
    expect(auditEventsRes.error).toBeNull();
    const actions = (auditEventsRes.data ?? []).map((row) => row.action);
    expect(actions).toContain("admin.bootstrapped");
    expect(actions).toContain("catalog.product_published");
    expect(actions).toContain("admin.granted");
    expect(actions).toContain("org_access.enabled");
    expect(actions).toContain("org_access.suspended");
    expect(actions).toContain("org_access.revoked");
    expect(actions).toContain("admin.revoked");

    await expect(
      sql`
        UPDATE public.platform_admin_audit_events
        SET action = 'tampered'
        WHERE actor_user_id = ${primaryAdmin.id}::uuid
      `,
    ).rejects.toThrow(/append-only/i);

    await expect(
      sql`
        DELETE FROM public.platform_admin_audit_events
        WHERE actor_user_id = ${primaryAdmin.id}::uuid
      `,
    ).rejects.toThrow(/append-only/i);

    // 8. Milestone 03.5 operational RPCs & server integration services:
    //    - Aggregate access counts and audit actors work for super_admin & fail closed for revoked operator.
    const accessSummaryRes = await primaryAdmin.client.rpc("admin_get_product_access_summary");
    expect(accessSummaryRes.error).toBeNull();
    const productSummary = accessSummaryRes.data?.find(
      (row) => row.product_id === savedProduct!.id,
    );
    expect(Number(productSummary?.revoked_count ?? 0)).toBeGreaterThanOrEqual(1);

    const actorsRes = await primaryAdmin.client.rpc("admin_list_audit_actors");
    expect(actorsRes.error).toBeNull();
    expect(actorsRes.data?.some((actor) => actor.user_id === primaryAdmin.id)).toBe(true);

    const revokedSummaryRes = await secondaryOperator.client.rpc(
      "admin_get_product_access_summary",
    );
    expect(revokedSummaryRes.error?.code).toBe("42501");

    const revokedActorsRes = await secondaryOperator.client.rpc("admin_list_audit_actors");
    expect(revokedActorsRes.error?.code).toBe("42501");

    // Operational health integration check using authenticated admin RLS client.
    const health = await getPlatformOperationalHealth(primaryAdmin.client);
    expect(health.indicators.map((i) => i.id)).toEqual([
      "liveness",
      "readiness",
      "database",
      "supabase_auth",
      "configuration",
      "registry",
      "catalog",
      "recent_errors",
    ]);
    expect(health.indicators.find((i) => i.id === "liveness")?.state).toBe("healthy");
    expect(health.indicators.find((i) => i.id === "database")?.state).toBe("healthy");

    // Diagnostics integration check picks up the live DB catalog product & revoked count.
    const diagnostics = await getPlatformRegistryDiagnostics(primaryAdmin.client);
    expect(diagnostics.checked).toBe(true);
    const diagRow = diagnostics.report.rows.find((row) => row.moduleId === testModuleId);
    expect(diagRow?.revokedOrgCount).toBe(1);
    expect(diagRow?.catalogStatus).toBe("published");

    // Paginated & filtered audit query integration check.
    const parsedFilter = parseAuditFilterParams({
      actor: primaryAdmin.id,
      action: "catalog.product_published",
      pageSize: "10",
    });
    const auditPage = await queryPlatformAuditEvents(parsedFilter.filters, primaryAdmin.client);
    expect(auditPage.queryError).toBeNull();
    expect(auditPage.events.length).toBeGreaterThanOrEqual(1);
    expect(auditPage.events[0]?.actorEmail).toBe(primaryAdmin.email);

    const detailFilter = parseAuditFilterParams({
      event: auditPage.events[0]!.id,
    });
    const detailQuery = await queryPlatformAuditEvents(detailFilter.filters, primaryAdmin.client);
    expect(detailQuery.selectedEvent?.id).toBe(auditPage.events[0]!.id);
  });
});

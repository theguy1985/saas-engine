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
  listCustomerProductCatalog,
  resolveProductAccess,
} from "@/lib/platform/contracts.server";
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

async function signUpTestUser(
  url: string,
  publishableKey: string,
  label: string,
): Promise<TestUser> {
  const client = createStatelessClient(url, publishableKey);
  const suffix = crypto.randomUUID().slice(0, 8);
  const email = `catalog-db-${label}-${suffix}@example.com`;
  const password = `TestPass!${crypto.randomUUID()}`;

  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { data: { display_name: `Catalog User ${label}` } },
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

describe("Milestone 03.3 — Product Catalog & Organization Product Access RLS", () => {
  let sql: postgres.Sql;
  let supabaseUrl: string;
  let publishableKey: string;
  const createdUserIds: string[] = [];
  const createdOrgIds: string[] = [];
  const createdProductIds: string[] = [];

  beforeAll(() => {
    const publicEnv = getPublicEnv();
    const serverEnv = getServerEnv();
    if (
      !publicEnv.supabase.configured ||
      !publicEnv.supabase.url ||
      !publicEnv.supabase.publishableKey ||
      !serverEnv.databaseUrl
    ) {
      throw new Error(
        "Local Supabase environment variables and DATABASE_URL are required for catalog DB tests.",
      );
    }
    supabaseUrl = publicEnv.supabase.url;
    publishableKey = publicEnv.supabase.publishableKey;
    sql = postgres(serverEnv.databaseUrl, { max: 5 });
  });

  afterAll(async () => {
    if (createdOrgIds.length > 0) {
      await sql`DELETE FROM public.organizations WHERE id = ANY(${createdOrgIds}::uuid[])`;
    }
    if (createdProductIds.length > 0) {
      await sql`DELETE FROM public.platform_products WHERE id = ANY(${createdProductIds}::uuid[])`;
    }
    if (createdUserIds.length > 0) {
      await sql`DELETE FROM auth.users WHERE id = ANY(${createdUserIds}::uuid[])`;
    }
    await sql.end();
  });

  it("enforces RLS, read-only client privileges, constraints, and status transition guards", async () => {
    const rlsRows = await sql`
      SELECT relname, relrowsecurity
      FROM pg_class
      WHERE oid IN ('public.platform_products'::regclass, 'public.organization_product_access'::regclass)
      ORDER BY relname
    `;
    expect(rlsRows).toEqual([
      { relname: "organization_product_access", relrowsecurity: true },
      { relname: "platform_products", relrowsecurity: true },
    ]);

    const writePrivileges = await sql`
      SELECT table_name, privilege_type
      FROM information_schema.table_privileges
      WHERE grantee IN ('anon', 'authenticated')
        AND table_schema = 'public'
        AND table_name IN ('platform_products', 'organization_product_access')
        AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE')
    `;
    expect(writePrivileges).toEqual([]);

    const fkBehavior = await sql`
      SELECT conname, confdeltype::text AS delete_action
      FROM pg_constraint
      WHERE conname IN (
        'organization_product_access_organization_id_fkey',
        'organization_product_access_product_id_fkey'
      )
      ORDER BY conname
    `;
    expect(fkBehavior).toEqual([
      { conname: "organization_product_access_organization_id_fkey", delete_action: "c" },
      { conname: "organization_product_access_product_id_fkey", delete_action: "r" },
    ]);

    const anonClient = createStatelessClient(supabaseUrl, publishableKey);
    const { data: anonCatalog, error: anonCatalogErr } = await anonClient
      .from("platform_products")
      .select("id");
    expect(anonCatalog).toBeNull();
    expect(anonCatalogErr).not.toBeNull();

    const { data: anonAccess, error: anonAccessErr } = await anonClient
      .from("organization_product_access")
      .select("id");
    expect(anonAccess).toBeNull();
    expect(anonAccessErr).not.toBeNull();
  });

  it("isolates draft/retired catalog rows, blocks self-granting by org owners, and enforces tenant isolation", async () => {
    const ownerA = await signUpTestUser(supabaseUrl, publishableKey, "owner-a");
    const memberA = await signUpTestUser(supabaseUrl, publishableKey, "member-a");
    const ownerB = await signUpTestUser(supabaseUrl, publishableKey, "owner-b");
    createdUserIds.push(ownerA.id, memberA.id, ownerB.id);

    const suffix = crypto.randomUUID().slice(0, 8);
    const { data: orgA } = await ownerA.client.rpc("create_organization", {
      org_name: `Catalog Org A ${suffix}`,
      org_slug: `catalog-org-a-${suffix}`,
    });
    const { data: orgB } = await ownerB.client.rpc("create_organization", {
      org_name: `Catalog Org B ${suffix}`,
      org_slug: `catalog-org-b-${suffix}`,
    });
    const orgAId = orgA!.id;
    const orgBId = orgB!.id;
    createdOrgIds.push(orgAId, orgBId);

    await sql`
      INSERT INTO public.organization_memberships (organization_id, user_id, role)
      VALUES (${orgAId}::uuid, ${memberA.id}::uuid, 'member')
    `;

    // Seed draft, published, and retired catalog products via admin SQL.
    const draftModuleId = `draft-${suffix}`;
    const retiredModuleId = `retired-${suffix}`;
    const publishedModuleId = "commercial-fixture";

    // Clean any leftover commercial-fixture product from an interrupted run before inserting.
    const existingFixture = await sql`
      SELECT id FROM public.platform_products WHERE module_id = ${publishedModuleId}
    `;
    if (existingFixture[0]?.id) {
      await sql`
        DELETE FROM public.organization_product_access WHERE product_id = ${existingFixture[0].id}::uuid
      `;
      await sql`DELETE FROM public.platform_products WHERE id = ${existingFixture[0].id}::uuid`;
    }

    const [draftRow] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${draftModuleId}, 'Draft Product', 'Not public yet', 'draft')
      RETURNING id::text AS id
    `;
    const [publishedRow] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${publishedModuleId}, 'Commercial Fixture', 'Live catalog item', 'published')
      RETURNING id::text AS id
    `;
    const [retiredRow] = await sql`
      INSERT INTO public.platform_products (module_id, name, description, status)
      VALUES (${retiredModuleId}, 'Retired Product', 'Legacy product', 'retired')
      RETURNING id::text AS id
    `;
    createdProductIds.push(draftRow!.id, publishedRow!.id, retiredRow!.id);

    // Controlled catalog transition guard: retired cannot transition back to published.
    await expect(
      sql`UPDATE public.platform_products SET status = 'published' WHERE id = ${retiredRow!.id}::uuid`,
    ).rejects.toThrow(/Retired catalog products cannot transition back/);

    // Customer-facing catalog SELECT returns ONLY published rows (draft/retired hidden by RLS).
    const { data: visibleProducts, error: catalogErr } = await ownerA.client
      .from("platform_products")
      .select("id, module_id, status")
      .in("id", [draftRow!.id, publishedRow!.id, retiredRow!.id]);
    expect(catalogErr).toBeNull();
    expect(visibleProducts).toEqual([
      { id: publishedRow!.id, module_id: publishedModuleId, status: "published" },
    ]);

    // Organization owners and members CANNOT insert, update, or delete organization_product_access directly.
    const { error: ownerInsertAccessErr } = await ownerA.client
      .from("organization_product_access")
      .insert({
        organization_id: orgAId,
        product_id: publishedRow!.id,
        status: "enabled",
        enabled_at: new Date().toISOString(),
      });
    expect(ownerInsertAccessErr).not.toBeNull();
    expect(ownerInsertAccessErr?.code).toBe("42501");

    const { error: memberInsertAccessErr } = await memberA.client
      .from("organization_product_access")
      .insert({
        organization_id: orgAId,
        product_id: publishedRow!.id,
        status: "enabled",
        enabled_at: new Date().toISOString(),
      });
    expect(memberInsertAccessErr).not.toBeNull();
    expect(memberInsertAccessErr?.code).toBe("42501");

    // Admin provisions enabled access for Org A and suspended access for Org B.
    const [accessA] = await sql`
      INSERT INTO public.organization_product_access (organization_id, product_id, status, enabled_at)
      VALUES (${orgAId}::uuid, ${publishedRow!.id}::uuid, 'enabled', now())
      RETURNING id::text AS id
    `;
    await sql`
      INSERT INTO public.organization_product_access (organization_id, product_id, status, suspended_at)
      VALUES (${orgBId}::uuid, ${publishedRow!.id}::uuid, 'suspended', now())
    `;

    // Owner A cannot read Org B's access record via RLS.
    const { data: orgAOwnAccess } = await ownerA.client
      .from("organization_product_access")
      .select("organization_id, status");
    expect(orgAOwnAccess).toEqual([{ organization_id: orgAId, status: "enabled" }]);

    // Owner A cannot update status on their own access row.
    const { error: ownerUpdateAccessErr } = await ownerA.client
      .from("organization_product_access")
      .update({ status: "suspended", suspended_at: new Date().toISOString() })
      .eq("id", accessA!.id);
    expect(ownerUpdateAccessErr).not.toBeNull();
    expect(ownerUpdateAccessErr?.code).toBe("42501");

    // Restrictive FK prevents deleting a catalog product while access history exists.
    await expect(
      sql`DELETE FROM public.platform_products WHERE id = ${publishedRow!.id}::uuid`,
    ).rejects.toThrow();

    // Server-side resolver + navigation integration with injected fixture registry:
    const testRegistry = createProductRegistry([
      projectsModuleManifest,
      commercialFixtureModuleManifest,
    ]);

    expect(
      await resolveProductAccess({
        moduleId: "commercial-fixture",
        organizationId: orgAId,
        supabase: memberA.client,
        user: memberA.user,
        registry: testRegistry,
      }),
    ).toMatchObject({ allowed: true, reason: "access_granted", organizationId: orgAId });

    // Owner B probing Org A fails closed with organization_membership_required.
    expect(
      await resolveProductAccess({
        moduleId: "commercial-fixture",
        organizationId: orgAId,
        supabase: ownerB.client,
        user: ownerB.user,
        registry: testRegistry,
      }),
    ).toMatchObject({ allowed: false, reason: "organization_membership_required" });

    // Owner B with Org B sees suspended denial.
    expect(
      await resolveProductAccess({
        moduleId: "commercial-fixture",
        organizationId: orgBId,
        supabase: ownerB.client,
        user: ownerB.user,
        registry: testRegistry,
      }),
    ).toMatchObject({ allowed: false, reason: "product_suspended" });

    // Navigation filtering: Member A in Org A sees Projects + Commercial Fixture; Owner B in Org B sees Projects only.
    const navA = await getAuthorizedProductNavigation({
      user: memberA.user,
      activeOrganizationId: orgAId,
      supabase: memberA.client,
      registry: testRegistry,
    });
    expect(navA.map((item) => item.moduleId)).toEqual(["projects", "commercial-fixture"]);

    const navB = await getAuthorizedProductNavigation({
      user: ownerB.user,
      activeOrganizationId: orgBId,
      supabase: ownerB.client,
      registry: testRegistry,
    });
    expect(navB.map((item) => item.moduleId)).toEqual(["projects"]);

    // Customer catalog listing excludes internal/draft/retired/missing-module entries cleanly.
    const catalogA = await listCustomerProductCatalog({
      registry: testRegistry,
      supabase: memberA.client,
      user: memberA.user,
    });
    expect(catalogA.products.map((p) => p.moduleId)).toEqual(["commercial-fixture"]);
    expect(catalogA.products[0]?.decision.allowed).toBe(true);

    // Deleting Org B cascades cleanly to Org B's organization_product_access rows.
    const { error: deleteOrgBErr } = await ownerB.client
      .from("organizations")
      .delete()
      .eq("id", orgBId);
    expect(deleteOrgBErr).toBeNull();

    const remainingOrgBAccess = await sql`
      SELECT id FROM public.organization_product_access WHERE organization_id = ${orgBId}::uuid
    `;
    expect(remainingOrgBAccess).toEqual([]);
  });
});

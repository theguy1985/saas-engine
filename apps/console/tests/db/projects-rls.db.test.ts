import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";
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
  const email = `proj-db-${label}-${suffix}@example.com`;
  const password = `TestPass!${crypto.randomUUID()}`;

  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { data: { display_name: `Project User ${label}` } },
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

describe("Milestone 03.1 — Projects RLS, Role Permissions & Tenant Isolation", () => {
  let sql: postgres.Sql;
  let supabaseUrl: string;
  let publishableKey: string;
  const createdUserIds: string[] = [];
  const createdOrgIds: string[] = [];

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
        "Local Supabase environment variables and DATABASE_URL are required for project DB tests.",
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
    if (createdUserIds.length > 0) {
      await sql`DELETE FROM auth.users WHERE id = ANY(${createdUserIds}::uuid[])`;
    }
    await sql.end();
  });

  it("enforces schema constraints, RLS activation, indexes, and least-privilege grants on public.projects", async () => {
    const [tableState] = await sql`
      SELECT relrowsecurity AS rls_enabled
      FROM pg_class
      WHERE oid = 'public.projects'::regclass
    `;
    expect(tableState?.rls_enabled).toBe(true);

    const [indexState] = await sql`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'projects'
        AND indexname = 'projects_org_status_created_idx'
    `;
    expect(indexState?.indexname).toBe("projects_org_status_created_idx");

    const deletePrivilege = await sql`
      SELECT privilege_type
      FROM information_schema.table_privileges
      WHERE grantee = 'authenticated'
        AND table_schema = 'public'
        AND table_name = 'projects'
        AND privilege_type = 'DELETE'
    `;
    expect(deletePrivilege).toEqual([]);

    const updatableColumns = await sql`
      SELECT column_name
      FROM information_schema.column_privileges
      WHERE grantee = 'authenticated'
        AND table_schema = 'public'
        AND table_name = 'projects'
        AND privilege_type = 'UPDATE'
      ORDER BY column_name
    `;
    expect(updatableColumns.map((row) => row.column_name)).toEqual([
      "description",
      "name",
      "slug",
      "status",
    ]);

    const anonClient = createStatelessClient(supabaseUrl, publishableKey);
    const { data: anonRows, error: anonErr } = await anonClient
      .from("projects")
      .select("id")
      .limit(1);
    expect(anonRows).toBeNull();
    expect(anonErr).not.toBeNull();
  });

  it("isolates projects across organizations and enforces role-based metadata vs archive/restore permissions", async () => {
    const ownerA = await signUpTestUser(supabaseUrl, publishableKey, "owner-a");
    const adminA = await signUpTestUser(supabaseUrl, publishableKey, "admin-a");
    const memberA = await signUpTestUser(supabaseUrl, publishableKey, "member-a");
    const ownerB = await signUpTestUser(supabaseUrl, publishableKey, "owner-b");
    createdUserIds.push(ownerA.id, adminA.id, memberA.id, ownerB.id);

    const suffix = crypto.randomUUID().slice(0, 8);
    const { data: orgA } = await ownerA.client.rpc("create_organization", {
      org_name: `Org A ${suffix}`,
      org_slug: `proj-org-a-${suffix}`,
    });
    const { data: orgB } = await ownerB.client.rpc("create_organization", {
      org_name: `Org B ${suffix}`,
      org_slug: `proj-org-b-${suffix}`,
    });
    const orgAId = orgA!.id;
    const orgBId = orgB!.id;
    createdOrgIds.push(orgAId, orgBId);

    // Add Admin A and Member A to Org A.
    await sql`
      INSERT INTO public.organization_memberships (organization_id, user_id, role)
      VALUES
        (${orgAId}::uuid, ${adminA.id}::uuid, 'admin'),
        (${orgAId}::uuid, ${memberA.id}::uuid, 'member')
    `;

    // Member A creates a project inside Org A.
    const { data: memberCreatedProj, error: createErr } = await memberA.client
      .from("projects")
      .insert({
        organization_id: orgAId,
        name: "Member Portal",
        slug: "shared-slug",
        description: "Initial description",
        created_by: memberA.id,
      })
      .select("*")
      .single();
    expect(createErr).toBeNull();
    expect(memberCreatedProj?.status).toBe("active");
    expect(memberCreatedProj?.created_by).toBe(memberA.id);

    // Identical slug in Org B succeeds cleanly.
    const { data: orgBProj, error: orgBCreateErr } = await ownerB.client
      .from("projects")
      .insert({
        organization_id: orgBId,
        name: "Org B Service",
        slug: "shared-slug",
        description: "Private to Org B",
        created_by: ownerB.id,
      })
      .select("*")
      .single();
    expect(orgBCreateErr).toBeNull();
    expect(orgBProj?.id).not.toBe(memberCreatedProj?.id);

    // Duplicate slug within Org A is rejected (23505).
    const { error: dupSlugErr } = await ownerA.client.from("projects").insert({
      organization_id: orgAId,
      name: "Duplicate Portal",
      slug: "shared-slug",
      created_by: ownerA.id,
    });
    expect(dupSlugErr).not.toBeNull();
    expect(dupSlugErr?.code).toBe("23505");

    // Cross-tenant isolation: Org A users cannot read or update Org B's project, and cannot insert into Org B.
    const { data: crossRead } = await ownerA.client
      .from("projects")
      .select("id")
      .eq("id", orgBProj!.id);
    expect(crossRead).toEqual([]);

    const { data: crossUpdate } = await ownerA.client
      .from("projects")
      .update({ name: "Tampered" })
      .eq("id", orgBProj!.id)
      .select("id");
    expect(crossUpdate).toEqual([]);

    const { error: crossInsertErr } = await ownerA.client.from("projects").insert({
      organization_id: orgBId,
      name: "Cross Tenant Insert",
      slug: "cross-tenant",
      created_by: ownerA.id,
    });
    expect(crossInsertErr).not.toBeNull();
    expect(crossInsertErr?.code).toBe("42501");

    // Spoofing created_by on insert is rejected by RLS.
    const { error: spoofCreatorErr } = await memberA.client.from("projects").insert({
      organization_id: orgAId,
      name: "Spoofed Creator",
      slug: "spoofed-creator",
      created_by: ownerA.id,
    });
    expect(spoofCreatorErr).not.toBeNull();
    expect(spoofCreatorErr?.code).toBe("42501");

    // Member A can update project name and description.
    const { data: memberUpdated, error: memberUpdateErr } = await memberA.client
      .from("projects")
      .update({
        name: "Member Portal Updated",
        description: "Updated by member",
      })
      .eq("id", memberCreatedProj!.id)
      .select("name, description, updated_at")
      .single();
    expect(memberUpdateErr).toBeNull();
    expect(memberUpdated?.name).toBe("Member Portal Updated");
    expect(memberUpdated?.description).toBe("Updated by member");

    // Member A CANNOT archive the project (rejected with 42501).
    const { error: memberArchiveErr } = await memberA.client
      .from("projects")
      .update({ status: "archived" })
      .eq("id", memberCreatedProj!.id);
    expect(memberArchiveErr).not.toBeNull();
    expect(memberArchiveErr?.code).toBe("42501");

    // Admin A CAN archive the project, and Owner A CAN restore it (and vice versa).
    const { data: adminArchived, error: adminArchiveErr } = await adminA.client
      .from("projects")
      .update({ status: "archived" })
      .eq("id", memberCreatedProj!.id)
      .select("status")
      .single();
    expect(adminArchiveErr).toBeNull();
    expect(adminArchived?.status).toBe("archived");

    // Member A CANNOT restore an archived project.
    const { error: memberRestoreErr } = await memberA.client
      .from("projects")
      .update({ status: "active" })
      .eq("id", memberCreatedProj!.id);
    expect(memberRestoreErr).not.toBeNull();
    expect(memberRestoreErr?.code).toBe("42501");

    const { data: ownerRestored, error: ownerRestoreErr } = await ownerA.client
      .from("projects")
      .update({ status: "active" })
      .eq("id", memberCreatedProj!.id)
      .select("status")
      .single();
    expect(ownerRestoreErr).toBeNull();
    expect(ownerRestored?.status).toBe("active");

    // Immutable fields: Owner A cannot change organization_id or created_by.
    const { error: moveOrgErr } = await ownerA.client
      .from("projects")
      .update({ organization_id: orgBId })
      .eq("id", memberCreatedProj!.id);
    expect(moveOrgErr).not.toBeNull();
    expect(moveOrgErr?.code).toBe("42501");

    const { error: changeCreatorErr } = await ownerA.client
      .from("projects")
      .update({ created_by: ownerA.id })
      .eq("id", memberCreatedProj!.id);
    expect(changeCreatorErr).not.toBeNull();
    expect(changeCreatorErr?.code).toBe("42501");

    // Direct deletion is denied for all roles.
    const { error: deleteErr } = await ownerA.client
      .from("projects")
      .delete()
      .eq("id", memberCreatedProj!.id);
    expect(deleteErr).not.toBeNull();
    expect(deleteErr?.code).toBe("42501");
  });

  it("cascades project deletion cleanly when parent organization is deleted", async () => {
    const owner = await signUpTestUser(supabaseUrl, publishableKey, "cascade-owner");
    createdUserIds.push(owner.id);

    const suffix = crypto.randomUUID().slice(0, 8);
    const { data: org } = await owner.client.rpc("create_organization", {
      org_name: `Cascade Org ${suffix}`,
      org_slug: `cascade-org-${suffix}`,
    });
    const orgId = org!.id;

    const { data: proj, error: projErr } = await owner.client
      .from("projects")
      .insert({
        organization_id: orgId,
        name: "Cascade Project",
        slug: "cascade-project",
        created_by: owner.id,
      })
      .select("id")
      .single();
    expect(projErr).toBeNull();

    const { error: deleteOrgErr } = await owner.client
      .from("organizations")
      .delete()
      .eq("id", orgId);
    expect(deleteOrgErr).toBeNull();

    const remainingProjects = await sql`
      SELECT id FROM public.projects WHERE id = ${proj!.id}::uuid
    `;
    expect(remainingProjects).toEqual([]);
  });
});

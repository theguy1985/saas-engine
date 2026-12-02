import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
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

interface TestUserAccount {
  id: string;
  email: string;
  client: SupabaseClient<Database>;
}

function createAnonSupabaseClient(url: string, publishableKey: string): SupabaseClient<Database> {
  return createClient<Database>(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

async function createAuthenticatedTestUser(
  url: string,
  publishableKey: string,
  label: string,
  displayName: string,
): Promise<TestUserAccount> {
  const client = createAnonSupabaseClient(url, publishableKey);
  const suffix = crypto.randomUUID().slice(0, 8);
  const email = `rls-test-${label}-${suffix}@example.com`;
  const password = `TestPass!${crypto.randomUUID()}`;

  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: {
      data: {
        display_name: displayName,
      },
    },
  });

  if (error || !data.user || !data.session) {
    throw new Error(
      `Failed to sign up test user ${label}: ${error?.message ?? "missing user or session"}`,
    );
  }

  return {
    id: data.user.id,
    email,
    client,
  };
}

describe("Milestone 02.1 — Identity & Multi-Tenancy Database Foundation", () => {
  let sql: postgres.Sql;
  let supabaseUrl: string;
  let publishableKey: string;
  let anonClient: SupabaseClient<Database>;
  let userA: TestUserAccount;
  let userB: TestUserAccount;
  let userC: TestUserAccount;
  const createdUserIds: string[] = [];
  const createdOrgIds: string[] = [];

  beforeAll(async () => {
    const publicEnv = getPublicEnv({ requireSupabase: true });
    const serverEnv = getServerEnv({ requireDatabase: true });

    if (!publicEnv.supabase.url || !publicEnv.supabase.publishableKey || !serverEnv.databaseUrl) {
      throw new Error("Supabase URL, publishable key, and DATABASE_URL must be configured.");
    }

    supabaseUrl = publicEnv.supabase.url;
    publishableKey = publicEnv.supabase.publishableKey;
    sql = postgres(serverEnv.databaseUrl, { max: 5, connect_timeout: 5 });

    anonClient = createAnonSupabaseClient(supabaseUrl, publishableKey);
    userA = await createAuthenticatedTestUser(
      supabaseUrl,
      publishableKey,
      "user-a",
      "Alice Tester",
    );
    createdUserIds.push(userA.id);

    userB = await createAuthenticatedTestUser(supabaseUrl, publishableKey, "user-b", "Bob Tester");
    createdUserIds.push(userB.id);

    userC = await createAuthenticatedTestUser(
      supabaseUrl,
      publishableKey,
      "user-c",
      "Charlie Tester",
    );
    createdUserIds.push(userC.id);
  });

  afterAll(async () => {
    if (sql) {
      try {
        if (createdOrgIds.length > 0) {
          await sql`DELETE FROM public.organizations WHERE id = ANY(${createdOrgIds}::uuid[])`;
        }
        if (createdUserIds.length > 0) {
          await sql`DELETE FROM auth.users WHERE id = ANY(${createdUserIds}::uuid[])`;
        }
      } finally {
        await sql.end({ timeout: 5 });
      }
    }
  });

  describe("Schema, Constraints, Indexes & Security Posture", () => {
    it("creates profiles, organizations, and organization_memberships with RLS enabled", async () => {
      const tables = await sql<Array<{ tablename: string; rowsecurity: boolean }>>`
        SELECT c.relname AS tablename, c.relrowsecurity AS rowsecurity
        FROM pg_class AS c
        JOIN pg_namespace AS n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind = 'r'
          AND c.relname IN ('profiles', 'organizations', 'organization_memberships')
        ORDER BY c.relname
      `;

      expect(tables).toEqual([
        { tablename: "organization_memberships", rowsecurity: true },
        { tablename: "organizations", rowsecurity: true },
        { tablename: "profiles", rowsecurity: true },
      ]);
    });

    it("contains the expected columns for profiles, organizations, and organization_memberships", async () => {
      const columns = await sql<Array<{ table_name: string; column_name: string }>>`
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name IN ('profiles', 'organizations', 'organization_memberships')
        ORDER BY table_name, ordinal_position
      `;

      const byTable = new Map<string, string[]>();
      for (const col of columns) {
        const list = byTable.get(col.table_name) ?? [];
        list.push(col.column_name);
        byTable.set(col.table_name, list);
      }

      expect(byTable.get("profiles")).toEqual([
        "id",
        "display_name",
        "avatar_url",
        "created_at",
        "updated_at",
        "active_organization_id",
      ]);
      expect(byTable.get("organizations")).toEqual([
        "id",
        "name",
        "slug",
        "created_by",
        "created_at",
        "updated_at",
      ]);
      expect(byTable.get("organization_memberships")).toEqual([
        "id",
        "organization_id",
        "user_id",
        "role",
        "created_at",
        "updated_at",
      ]);
    });

    it("pins safe search_path on security functions and revokes execution from anon", async () => {
      const funcs = await sql<
        Array<{
          schema: string;
          name: string;
          security_definer: boolean;
          config: string[] | null;
          anon_can_exec: boolean;
        }>
      >`
        SELECT
          n.nspname AS schema,
          p.proname AS name,
          p.prosecdef AS security_definer,
          p.proconfig AS config,
          has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec
        FROM pg_proc AS p
        JOIN pg_namespace AS n ON n.oid = p.pronamespace
        WHERE (n.nspname = 'private' AND p.proname IN (
          'set_updated_at',
          'handle_new_user',
          'is_organization_member',
          'has_organization_role',
          'guard_organization_membership_changes'
        ))
        OR (n.nspname = 'public' AND p.proname = 'create_organization')
        ORDER BY n.nspname, p.proname
      `;

      expect(funcs).toHaveLength(6);
      for (const fn of funcs) {
        expect(fn.config).toContain('search_path=""');
        expect(fn.anon_can_exec).toBe(false);
        if (fn.name !== "set_updated_at") {
          expect(fn.security_definer).toBe(true);
        }
      }
    });

    it("enforces foreign keys, slug uniqueness, slug format, role enum, and unique memberships", async () => {
      // Orphan profile without matching auth.users row is rejected by FK.
      const randomUserId = crypto.randomUUID();
      await expect(
        sql`INSERT INTO public.profiles (id, display_name) VALUES (${randomUserId}::uuid, 'Orphan')`,
      ).rejects.toThrow();

      // Invalid organization slugs and blank names are rejected.
      const validSlug = `schema-org-${crypto.randomUUID().slice(0, 8)}`;
      await expect(
        sql`INSERT INTO public.organizations (name, slug, created_by) VALUES ('   ', ${validSlug}, ${userA.id}::uuid)`,
      ).rejects.toThrow();

      for (const badSlug of [
        "A",
        "BadSlug",
        "-leading",
        "trailing-",
        "double--hyphen",
        "has_under",
      ]) {
        await expect(
          sql`INSERT INTO public.organizations (name, slug, created_by) VALUES ('Bad Org', ${badSlug}, ${userA.id}::uuid)`,
        ).rejects.toThrow();
      }

      // Valid organization insert works and duplicate slug is rejected.
      const [insertedOrg] = await sql<Array<{ id: string }>>`
        INSERT INTO public.organizations (name, slug, created_by)
        VALUES ('Schema Check Org', ${validSlug}, ${userA.id}::uuid)
        RETURNING id
      `;
      expect(insertedOrg?.id).toBeDefined();
      if (!insertedOrg) {
        throw new Error("Expected insertedOrg");
      }
      createdOrgIds.push(insertedOrg.id);

      await expect(
        sql`INSERT INTO public.organizations (name, slug, created_by) VALUES ('Duplicate Slug Org', ${validSlug}, ${userA.id}::uuid)`,
      ).rejects.toThrow();

      // Invalid role is rejected by enum.
      await expect(
        sql`
          INSERT INTO public.organization_memberships (organization_id, user_id, role)
          VALUES (${insertedOrg.id}::uuid, ${userA.id}::uuid, 'superadmin')
        `,
      ).rejects.toThrow();

      // Valid owner membership succeeds, duplicate (organization_id, user_id) is rejected.
      await sql`
        INSERT INTO public.organization_memberships (organization_id, user_id, role)
        VALUES (${insertedOrg.id}::uuid, ${userA.id}::uuid, 'owner')
      `;

      await expect(
        sql`
          INSERT INTO public.organization_memberships (organization_id, user_id, role)
          VALUES (${insertedOrg.id}::uuid, ${userA.id}::uuid, 'member')
        `,
      ).rejects.toThrow();

      // Membership organization_id and user_id are immutable on update.
      await expect(
        sql`
          UPDATE public.organization_memberships
          SET user_id = ${userB.id}::uuid
          WHERE organization_id = ${insertedOrg.id}::uuid AND user_id = ${userA.id}::uuid
        `,
      ).rejects.toThrow();

      // Clean up schema fixture org so subsequent RLS tests start with clean org memberships.
      await sql`DELETE FROM public.organizations WHERE id = ${insertedOrg.id}::uuid`;
    });

    it("automatically provisions profile on signup and refreshes updated_at on updates", async () => {
      const [profile] = await sql<
        Array<{ id: string; display_name: string | null; updated_at: Date }>
      >`
        SELECT id, display_name, updated_at
        FROM public.profiles
        WHERE id = ${userA.id}::uuid
      `;

      expect(profile).toBeDefined();
      expect(profile?.display_name).toBe("Alice Tester");

      // Wait briefly to ensure clock advances on update.
      await new Promise((resolve) => setTimeout(resolve, 25));
      const [updated] = await sql<Array<{ updated_at: Date }>>`
        UPDATE public.profiles
        SET display_name = 'Alice Updated'
        WHERE id = ${userA.id}::uuid
        RETURNING updated_at
      `;

      expect(updated?.updated_at.getTime()).toBeGreaterThan(profile!.updated_at.getTime());
    });
  });

  describe("Row-Level Security & Multi-Tenant Isolation (Real Supabase Auth + PostgREST)", () => {
    let orgAId: string;
    let orgBId: string;

    it("fails closed for unauthenticated (anon) callers on all tables and RPCs", async () => {
      const { data: profiles, error: profilesErr } = await anonClient.from("profiles").select("id");
      expect(profiles).toBeNull();
      expect(profilesErr).not.toBeNull();

      const { data: orgs, error: orgsErr } = await anonClient.from("organizations").select("id");
      expect(orgs).toBeNull();
      expect(orgsErr).not.toBeNull();

      const { data: memberships, error: memErr } = await anonClient
        .from("organization_memberships")
        .select("id");
      expect(memberships).toBeNull();
      expect(memErr).not.toBeNull();

      const { data: rpcOrg, error: rpcErr } = await anonClient.rpc("create_organization", {
        org_name: "Anon Org",
        org_slug: `anon-org-${crypto.randomUUID().slice(0, 8)}`,
      });
      expect(rpcOrg).toBeNull();
      expect(rpcErr).not.toBeNull();
    });

    it("enforces strict profile isolation (self-read/update only, immutable id)", async () => {
      // User A reads own profile.
      const { data: ownProfile, error: ownErr } = await userA.client
        .from("profiles")
        .select("id, display_name, avatar_url")
        .eq("id", userA.id)
        .single();
      expect(ownErr).toBeNull();
      expect(ownProfile?.id).toBe(userA.id);

      // User A updates own allowed fields.
      const { data: updatedOwn, error: updateErr } = await userA.client
        .from("profiles")
        .update({ display_name: "Alice Verified", avatar_url: "https://example.com/a.png" })
        .eq("id", userA.id)
        .select("id, display_name, avatar_url")
        .single();
      expect(updateErr).toBeNull();
      expect(updatedOwn?.display_name).toBe("Alice Verified");

      // User A cannot read User B's profile.
      const { data: otherProfiles, error: otherErr } = await userA.client
        .from("profiles")
        .select("id, display_name")
        .eq("id", userB.id);
      expect(otherErr).toBeNull();
      expect(otherProfiles).toEqual([]);

      // User A cannot list all profiles and see User B.
      const { data: allVisibleProfiles } = await userA.client.from("profiles").select("id");
      expect(allVisibleProfiles?.map((p) => p.id)).toEqual([userA.id]);

      // User A cannot update User B's profile.
      const { data: crossUpdate } = await userA.client
        .from("profiles")
        .update({ display_name: "Hacked Bob" })
        .eq("id", userB.id)
        .select("id");
      expect(crossUpdate).toEqual([]);

      // User A cannot change their own profile ID to User B's ID.
      const { error: idMutationErr } = await userA.client
        .from("profiles")
        .update({ id: userB.id })
        .eq("id", userA.id);
      expect(idMutationErr).not.toBeNull();

      // User A cannot directly insert or delete a profile row.
      const { error: insertErr } = await userA.client
        .from("profiles")
        .insert({ id: crypto.randomUUID(), display_name: "Fake" });
      expect(insertErr).not.toBeNull();

      const { error: deleteErr } = await userA.client.from("profiles").delete().eq("id", userA.id);
      expect(deleteErr).not.toBeNull();
    });

    it("prevents direct organization inserts and creates organization + owner membership atomically via RPC", async () => {
      // Direct INSERT into organizations is blocked so users cannot bypass membership rules.
      const { error: directInsertErr } = await userA.client.from("organizations").insert({
        name: "Bypass Org",
        slug: `bypass-${crypto.randomUUID().slice(0, 8)}`,
        created_by: userA.id,
      });
      expect(directInsertErr).not.toBeNull();

      // Atomic creation via RPC succeeds for User A and User B.
      const slugA = `org-alpha-${crypto.randomUUID().slice(0, 8)}`;
      const { data: orgA, error: orgAErr } = await userA.client.rpc("create_organization", {
        org_name: "Alpha Corp",
        org_slug: slugA,
      });
      expect(orgAErr).toBeNull();
      expect(orgA).not.toBeNull();
      orgAId = orgA!.id;
      createdOrgIds.push(orgAId);

      const slugB = `org-beta-${crypto.randomUUID().slice(0, 8)}`;
      const { data: orgB, error: orgBErr } = await userB.client.rpc("create_organization", {
        org_name: "Beta Labs",
        org_slug: slugB,
      });
      expect(orgBErr).toBeNull();
      expect(orgB).not.toBeNull();
      orgBId = orgB!.id;
      createdOrgIds.push(orgBId);

      // Verify User A is automatically recorded as owner of Org A.
      const { data: membershipsA, error: memAErr } = await userA.client
        .from("organization_memberships")
        .select("organization_id, user_id, role")
        .eq("organization_id", orgAId);
      expect(memAErr).toBeNull();
      expect(membershipsA).toEqual([
        {
          organization_id: orgAId,
          user_id: userA.id,
          role: "owner",
        },
      ]);
    });

    it("isolates organizations and memberships across tenants and supports multi-org membership", async () => {
      // User A cannot read Org B.
      const { data: orgBSeenByA, error: orgBErr } = await userA.client
        .from("organizations")
        .select("id, name")
        .eq("id", orgBId);
      expect(orgBErr).toBeNull();
      expect(orgBSeenByA).toEqual([]);

      // User A cannot read Org B's memberships.
      const { data: orgBMembersSeenByA, error: memBErr } = await userA.client
        .from("organization_memberships")
        .select("id, user_id, role")
        .eq("organization_id", orgBId);
      expect(memBErr).toBeNull();
      expect(orgBMembersSeenByA).toEqual([]);

      // User A cannot add themselves to Org B.
      const { error: selfJoinErr } = await userA.client.from("organization_memberships").insert({
        organization_id: orgBId,
        user_id: userA.id,
        role: "owner",
      });
      expect(selfJoinErr).not.toBeNull();

      // User B (owner of Org B) adds User A to Org B as a 'member' -> multi-org membership works.
      const { error: addMultiOrgErr } = await userB.client.from("organization_memberships").insert({
        organization_id: orgBId,
        user_id: userA.id,
        role: "member",
      });
      expect(addMultiOrgErr).toBeNull();

      // User A can now read both Org A and Org B.
      const { data: orgsForA } = await userA.client
        .from("organizations")
        .select("id")
        .order("created_at");
      expect(orgsForA?.map((o) => o.id).sort()).toEqual([orgAId, orgBId].sort());
    });

    it("prevents ordinary members and admins from escalating roles or managing unauthorized memberships", async () => {
      // User A is currently a 'member' of Org B.
      // Member cannot grant themselves admin or owner role.
      const { data: selfEscalateData } = await userA.client
        .from("organization_memberships")
        .update({ role: "owner" })
        .eq("organization_id", orgBId)
        .eq("user_id", userA.id)
        .select("role");
      expect(selfEscalateData).toEqual([]);

      // Member cannot update Org B details.
      const { data: orgUpdateByMember } = await userA.client
        .from("organizations")
        .update({ name: "Hijacked Beta" })
        .eq("id", orgBId)
        .select("id");
      expect(orgUpdateByMember).toEqual([]);

      // Member cannot delete Org B.
      const { data: orgDeleteByMember } = await userA.client
        .from("organizations")
        .delete()
        .eq("id", orgBId)
        .select("id");
      expect(orgDeleteByMember).toEqual([]);

      // Member cannot invite User C into Org B.
      const { error: memberInsertErr } = await userA.client
        .from("organization_memberships")
        .insert({
          organization_id: orgBId,
          user_id: userC.id,
          role: "member",
        });
      expect(memberInsertErr).not.toBeNull();

      // Owner (User B) promotes User A to 'admin' in Org B.
      const { data: promotedA, error: promoteErr } = await userB.client
        .from("organization_memberships")
        .update({ role: "admin" })
        .eq("organization_id", orgBId)
        .eq("user_id", userA.id)
        .select("role")
        .single();
      expect(promoteErr).toBeNull();
      expect(promotedA?.role).toBe("admin");

      // Admin (User A) CAN update Org B name.
      const { data: adminUpdatedOrg, error: adminOrgUpdateErr } = await userA.client
        .from("organizations")
        .update({ name: "Beta Labs Renamed" })
        .eq("id", orgBId)
        .select("name")
        .single();
      expect(adminOrgUpdateErr).toBeNull();
      expect(adminUpdatedOrg?.name).toBe("Beta Labs Renamed");

      // Admin (User A) CANNOT delete Org B (owner only).
      const { data: adminDeleteOrg } = await userA.client
        .from("organizations")
        .delete()
        .eq("id", orgBId)
        .select("id");
      expect(adminDeleteOrg).toEqual([]);

      // Admin (User A) CANNOT promote themselves to 'owner'.
      const { data: adminSelfOwner } = await userA.client
        .from("organization_memberships")
        .update({ role: "owner" })
        .eq("organization_id", orgBId)
        .eq("user_id", userA.id)
        .select("role");
      expect(adminSelfOwner).toEqual([]);

      // Admin (User A) CANNOT add User C as 'owner' or 'admin'.
      const { error: adminAddOwnerErr } = await userA.client
        .from("organization_memberships")
        .insert({
          organization_id: orgBId,
          user_id: userC.id,
          role: "owner",
        });
      expect(adminAddOwnerErr).not.toBeNull();

      const { error: adminAddAdminErr } = await userA.client
        .from("organization_memberships")
        .insert({
          organization_id: orgBId,
          user_id: userC.id,
          role: "admin",
        });
      expect(adminAddAdminErr).not.toBeNull();

      // Admin (User A) CAN add User C as 'member' and remove 'member' User C.
      const { error: adminAddMemberErr } = await userA.client
        .from("organization_memberships")
        .insert({
          organization_id: orgBId,
          user_id: userC.id,
          role: "member",
        });
      expect(adminAddMemberErr).toBeNull();

      // Admin (User A) CANNOT remove owner (User B).
      const { data: adminRemoveOwner } = await userA.client
        .from("organization_memberships")
        .delete()
        .eq("organization_id", orgBId)
        .eq("user_id", userB.id)
        .select("id");
      expect(adminRemoveOwner).toEqual([]);

      // Admin (User A) CAN remove member (User C).
      const { data: adminRemoveMember, error: adminRemoveMemberErr } = await userA.client
        .from("organization_memberships")
        .delete()
        .eq("organization_id", orgBId)
        .eq("user_id", userC.id)
        .select("user_id");
      expect(adminRemoveMemberErr).toBeNull();
      expect(adminRemoveMember).toEqual([{ user_id: userC.id }]);
    });

    it("prevents removing or demoting the last owner, while allowing handoff and org deletion", async () => {
      // User A is the sole owner of Org A. Demoting User A fails.
      const { error: demoteLastOwnerErr } = await userA.client
        .from("organization_memberships")
        .update({ role: "admin" })
        .eq("organization_id", orgAId)
        .eq("user_id", userA.id);
      expect(demoteLastOwnerErr).not.toBeNull();
      expect(demoteLastOwnerErr?.message).toContain("last owner");

      // Removing the sole owner fails.
      const { error: deleteLastOwnerErr } = await userA.client
        .from("organization_memberships")
        .delete()
        .eq("organization_id", orgAId)
        .eq("user_id", userA.id);
      expect(deleteLastOwnerErr).not.toBeNull();
      expect(deleteLastOwnerErr?.message).toContain("last owner");

      // Adding User C as a second owner allows User A to demote or leave safely.
      const { error: addSecondOwnerErr } = await userA.client
        .from("organization_memberships")
        .insert({
          organization_id: orgAId,
          user_id: userC.id,
          role: "owner",
        });
      expect(addSecondOwnerErr).toBeNull();

      const { error: demoteFormerOwnerErr } = await userA.client
        .from("organization_memberships")
        .update({ role: "member" })
        .eq("organization_id", orgAId)
        .eq("user_id", userA.id);
      expect(demoteFormerOwnerErr).toBeNull();

      // Former owner (now 'member') can leave Org A voluntarily.
      const { error: memberLeaveErr } = await userA.client
        .from("organization_memberships")
        .delete()
        .eq("organization_id", orgAId)
        .eq("user_id", userA.id);
      expect(memberLeaveErr).toBeNull();

      // Now User C is the sole owner of Org A; deleting Org A succeeds (cascade passes trigger).
      const { data: deletedOrg, error: deleteOrgErr } = await userC.client
        .from("organizations")
        .delete()
        .eq("id", orgAId)
        .select("id")
        .single();
      expect(deleteOrgErr).toBeNull();
      expect(deletedOrg?.id).toBe(orgAId);
    });

    it("prevents simultaneous owner demotions and removals from leaving an organization ownerless under concurrency", async () => {
      const slug = `concurrent-org-${crypto.randomUUID().slice(0, 8)}`;
      const { data: org, error: createErr } = await userA.client.rpc("create_organization", {
        org_name: "Concurrency Guard Org",
        org_slug: slug,
      });
      expect(createErr).toBeNull();
      expect(org).not.toBeNull();
      const orgId = org!.id;
      createdOrgIds.push(orgId);

      // Add User B as a second owner.
      const { error: addSecondOwnerErr } = await userA.client
        .from("organization_memberships")
        .insert({
          organization_id: orgId,
          user_id: userB.id,
          role: "owner",
        });
      expect(addSecondOwnerErr).toBeNull();

      // 1. Overlapping PostgreSQL transactions (READ COMMITTED):
      //    conn1 demotes User B and holds the parent organization lock while conn2
      //    simultaneously attempts to demote User A. Once conn1 commits, conn2 must fail.
      const conn1 = await sql.reserve();
      const conn2 = await sql.reserve();
      let conn1InTx = false;
      let conn2InTx = false;

      try {
        await conn1`BEGIN`;
        conn1InTx = true;
        await conn1`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userA.id, role: "authenticated" })}, true)`;
        await conn1`SET LOCAL ROLE authenticated`;

        await conn2`BEGIN`;
        conn2InTx = true;
        await conn2`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userB.id, role: "authenticated" })}, true)`;
        await conn2`SET LOCAL ROLE authenticated`;

        // conn1 demotes User B -> acquires FOR UPDATE lock on public.organizations(orgId).
        await conn1`
          UPDATE public.organization_memberships
          SET role = 'member'
          WHERE organization_id = ${orgId}::uuid AND user_id = ${userB.id}::uuid
        `;

        // conn2 concurrently attempts to demote User A -> blocks until conn1 finishes.
        let conn2Settled = false;
        const conn2UpdatePromise = conn2`
          UPDATE public.organization_memberships
          SET role = 'member'
          WHERE organization_id = ${orgId}::uuid AND user_id = ${userA.id}::uuid
        `.finally(() => {
          conn2Settled = true;
        });

        // Confirm conn2 is genuinely blocked waiting on PostgreSQL's lock before conn1 commits.
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(conn2Settled).toBe(false);

        await conn1`COMMIT`;
        conn1InTx = false;

        await expect(conn2UpdatePromise).rejects.toThrow(/last owner/i);

        await conn2`ROLLBACK`;
        conn2InTx = false;
      } finally {
        if (conn1InTx) {
          await conn1`ROLLBACK`.catch(() => {});
        }
        if (conn2InTx) {
          await conn2`ROLLBACK`.catch(() => {});
        }
        conn1.release();
        conn2.release();
      }

      const ownersAfterDemotionRace = await sql<Array<{ user_id: string }>>`
        SELECT user_id
        FROM public.organization_memberships
        WHERE organization_id = ${orgId}::uuid AND role = 'owner'
      `;
      expect(ownersAfterDemotionRace).toHaveLength(1);
      expect(ownersAfterDemotionRace[0]?.user_id).toBe(userA.id);

      // 2. Overlapping PostgreSQL DELETE transactions (READ COMMITTED):
      //    Promote User B back to 'owner', then have conn1 delete User B's membership
      //    while conn2 simultaneously attempts to delete User A's membership.
      const { error: restoreOwnerErr } = await userA.client
        .from("organization_memberships")
        .update({ role: "owner" })
        .eq("organization_id", orgId)
        .eq("user_id", userB.id);
      expect(restoreOwnerErr).toBeNull();

      const delConn1 = await sql.reserve();
      const delConn2 = await sql.reserve();
      let delConn1InTx = false;
      let delConn2InTx = false;

      try {
        await delConn1`BEGIN`;
        delConn1InTx = true;
        await delConn1`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userA.id, role: "authenticated" })}, true)`;
        await delConn1`SET LOCAL ROLE authenticated`;

        await delConn2`BEGIN`;
        delConn2InTx = true;
        await delConn2`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userB.id, role: "authenticated" })}, true)`;
        await delConn2`SET LOCAL ROLE authenticated`;

        // delConn1 removes User B -> acquires FOR UPDATE lock on public.organizations(orgId).
        await delConn1`
          DELETE FROM public.organization_memberships
          WHERE organization_id = ${orgId}::uuid AND user_id = ${userB.id}::uuid
        `;

        // delConn2 concurrently attempts to remove User A -> blocks until delConn1 commits.
        let delConn2Settled = false;
        const delConn2Promise = delConn2`
          DELETE FROM public.organization_memberships
          WHERE organization_id = ${orgId}::uuid AND user_id = ${userA.id}::uuid
        `.finally(() => {
          delConn2Settled = true;
        });

        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(delConn2Settled).toBe(false);

        await delConn1`COMMIT`;
        delConn1InTx = false;

        await expect(delConn2Promise).rejects.toThrow(/last owner/i);

        await delConn2`ROLLBACK`;
        delConn2InTx = false;
      } finally {
        if (delConn1InTx) {
          await delConn1`ROLLBACK`.catch(() => {});
        }
        if (delConn2InTx) {
          await delConn2`ROLLBACK`.catch(() => {});
        }
        delConn1.release();
        delConn2.release();
      }

      const ownersAfterOverlappingDelete = await sql<Array<{ user_id: string }>>`
        SELECT user_id
        FROM public.organization_memberships
        WHERE organization_id = ${orgId}::uuid AND role = 'owner'
      `;
      expect(ownersAfterOverlappingDelete).toHaveLength(1);
      expect(ownersAfterOverlappingDelete[0]?.user_id).toBe(userA.id);

      // 3. Simultaneous owner removals over Supabase PostgREST:
      //    Re-add User B as 'owner', then race User A and User B removing each other.
      //    Depending on arrival order, the second request either hits the last-owner trigger
      //    or finds its RLS authority already revoked (0 rows deleted); either way 1 owner remains.
      const { error: reAddOwnerErr } = await userA.client.from("organization_memberships").insert({
        organization_id: orgId,
        user_id: userB.id,
        role: "owner",
      });
      expect(reAddOwnerErr).toBeNull();

      const [removeBResult, removeAResult] = await Promise.all([
        userA.client
          .from("organization_memberships")
          .delete()
          .eq("organization_id", orgId)
          .eq("user_id", userB.id)
          .select("user_id"),
        userB.client
          .from("organization_memberships")
          .delete()
          .eq("organization_id", orgId)
          .eq("user_id", userA.id)
          .select("user_id"),
      ]);

      const results = [removeBResult, removeAResult];
      const succeededDeletes = results.filter(
        (r) => r.error === null && (r.data?.length ?? 0) === 1,
      );
      const blockedDeletes = results.filter(
        (r) =>
          (r.error !== null && /last owner/i.test(r.error.message)) ||
          (r.error === null && (r.data?.length ?? 0) === 0),
      );
      expect(succeededDeletes).toHaveLength(1);
      expect(blockedDeletes).toHaveLength(1);

      const ownersAfterRemovalRace = await sql<Array<{ user_id: string }>>`
        SELECT user_id
        FROM public.organization_memberships
        WHERE organization_id = ${orgId}::uuid AND role = 'owner'
      `;
      expect(ownersAfterRemovalRace).toHaveLength(1);
    });
  });
});

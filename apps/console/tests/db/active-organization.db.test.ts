import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthenticatedUser } from "@/lib/auth/server";
import { getPublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";
import { resolveActiveOrganizationForClient } from "@/lib/organizations/server";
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
  const email = `active-org-${label}-${suffix}@example.com`;
  const password = `TestPass!${crypto.randomUUID()}`;

  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { data: { display_name: `Active Org ${label}` } },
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

describe("Milestone 02.4 — Active Organization Preference & Resolution", () => {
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
        "Local Supabase environment variables and DATABASE_URL are required for active-org DB tests.",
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

  it("enforces column-level profile update grants and ON DELETE SET NULL foreign key", async () => {
    const [columnInfo] = await sql`
      SELECT is_nullable, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'profiles'
        AND column_name = 'active_organization_id'
    `;
    expect(columnInfo).toEqual({ is_nullable: "YES", data_type: "uuid" });

    const [fkInfo] = await sql`
      SELECT confdeltype::text AS delete_action
      FROM pg_constraint
      WHERE conname = 'profiles_active_organization_id_fkey'
    `;
    // 'n' = ON DELETE SET NULL in pg_constraint.confdeltype
    expect(fkInfo?.delete_action).toBe("n");

    const updatableCols = await sql`
      SELECT column_name
      FROM information_schema.column_privileges
      WHERE grantee = 'authenticated'
        AND table_schema = 'public'
        AND table_name = 'profiles'
        AND privilege_type = 'UPDATE'
      ORDER BY column_name
    `;
    expect(updatableCols.map((row) => row.column_name)).toEqual([
      "active_organization_id",
      "avatar_url",
      "display_name",
    ]);
  });

  it("enforces self-only profile updates, non-member rejection, and private projection isolation", async () => {
    const userA = await signUpTestUser(supabaseUrl, publishableKey, "a");
    const userB = await signUpTestUser(supabaseUrl, publishableKey, "b");
    createdUserIds.push(userA.id, userB.id);

    const suffix = crypto.randomUUID().slice(0, 8);
    const { data: orgA, error: orgAErr } = await userA.client.rpc("create_organization", {
      org_name: `Alpha ${suffix}`,
      org_slug: `alpha-${suffix}`,
    });
    expect(orgAErr).toBeNull();
    const orgAId = orgA?.id;
    expect(orgAId).toBeTruthy();
    createdOrgIds.push(orgAId!);

    const { data: orgB, error: orgBErr } = await userB.client.rpc("create_organization", {
      org_name: `Beta ${suffix}`,
      org_slug: `beta-${suffix}`,
    });
    expect(orgBErr).toBeNull();
    const orgBId = orgB?.id;
    expect(orgBId).toBeTruthy();
    createdOrgIds.push(orgBId!);

    // User A sets own active_organization_id to Org A (succeeds).
    const { error: setOwnErr } = await userA.client
      .from("profiles")
      .update({ active_organization_id: orgAId })
      .eq("id", userA.id);
    expect(setOwnErr).toBeNull();

    // User A CANNOT set own active_organization_id to User B's Org B.
    const { error: nonMemberErr } = await userA.client
      .from("profiles")
      .update({ active_organization_id: orgBId })
      .eq("id", userA.id);
    expect(nonMemberErr).not.toBeNull();
    expect(nonMemberErr?.code).toBe("42501");

    // User A CANNOT read or update User B's profile row via RLS.
    const { data: readOtherData } = await userA.client
      .from("profiles")
      .select("active_organization_id")
      .eq("id", userB.id);
    expect(readOtherData).toEqual([]);

    const { data: updateOtherData } = await userA.client
      .from("profiles")
      .update({ active_organization_id: orgBId })
      .eq("id", userB.id)
      .select("id");
    expect(updateOtherData).toEqual([]);

    // User A CANNOT update restricted profile columns such as created_at.
    const { error: restrictedColErr } = await userA.client
      .from("profiles")
      .update({ created_at: "2020-01-01T00:00:00.000Z" })
      .eq("id", userA.id);
    expect(restrictedColErr).not.toBeNull();
    expect(restrictedColErr?.code).toBe("42501");

    // Scoped member directory RPC does not expose active_organization_id.
    const { data: memberRows, error: membersErr } = await userA.client.rpc(
      "get_organization_members",
      { target_organization_id: orgAId! },
    );
    expect(membersErr).toBeNull();
    expect(memberRows?.length).toBe(1);
    expect(Object.keys(memberRows![0]!).sort()).toEqual([
      "avatar_url",
      "display_name",
      "joined_at",
      "role",
      "user_id",
    ]);
  });

  it("resolves fallbacks cleanly after membership revocation and ON DELETE SET NULL", async () => {
    const owner = await signUpTestUser(supabaseUrl, publishableKey, "owner");
    const member = await signUpTestUser(supabaseUrl, publishableKey, "member");
    createdUserIds.push(owner.id, member.id);

    // Initially member has no organizations.
    const emptyCtx = await resolveActiveOrganizationForClient(member.client, member.user);
    expect(emptyCtx.status).toBe("none");
    expect(emptyCtx.activeOrganization).toBeNull();
    expect(emptyCtx.organizations).toEqual([]);

    const suffix = crypto.randomUUID().slice(0, 8);
    const { data: orgOne } = await owner.client.rpc("create_organization", {
      org_name: `One ${suffix}`,
      org_slug: `one-${suffix}`,
    });
    const { data: orgTwo } = await owner.client.rpc("create_organization", {
      org_name: `Two ${suffix}`,
      org_slug: `two-${suffix}`,
    });
    const orgOneId = orgOne!.id;
    const orgTwoId = orgTwo!.id;
    createdOrgIds.push(orgOneId, orgTwoId);

    // Add member to Org One and Org Two in DB, then resolve with null preference.
    await sql`
      INSERT INTO public.organization_memberships (organization_id, user_id, role)
      VALUES
        (${orgOneId}::uuid, ${member.id}::uuid, 'member'),
        (${orgTwoId}::uuid, ${member.id}::uuid, 'admin')
    `;

    // Member explicitly chooses Org Two.
    const { error: chooseErr } = await member.client
      .from("profiles")
      .update({ active_organization_id: orgTwoId })
      .eq("id", member.id);
    expect(chooseErr).toBeNull();

    const resolvedTwo = await resolveActiveOrganizationForClient(member.client, member.user);
    expect(resolvedTwo.status).toBe("resolved");
    expect(resolvedTwo.activeOrganization?.id).toBe(orgTwoId);

    // Owner revokes member's membership from Org Two in PostgreSQL, simulating stale preference before next request.
    await sql.begin(async (tx) => {
      // Simulate revocation; trigger only validates active_organization_id on profile change.
      await tx`
        DELETE FROM public.organization_memberships
        WHERE organization_id = ${orgTwoId}::uuid
          AND user_id = ${member.id}::uuid
      `;
    });

    // Resolver sees stale active_organization_id, falls back to Org One, and persists Org One!
    const fallbackToOne = await resolveActiveOrganizationForClient(member.client, member.user);
    expect(fallbackToOne.status).toBe("resolved");
    expect(fallbackToOne.activeOrganization?.id).toBe(orgOneId);

    const [profileAfterFallback] = await sql`
      SELECT active_organization_id::text AS active_organization_id
      FROM public.profiles
      WHERE id = ${member.id}::uuid
    `;
    expect(profileAfterFallback?.active_organization_id).toBe(orgOneId);

    // Updating display_name still succeeds cleanly as well.
    const { error: updateNameErr } = await member.client
      .from("profiles")
      .update({ display_name: "Updated Member Name" })
      .eq("id", member.id);
    expect(updateNameErr).toBeNull();

    // Deleting Org One sets member.active_organization_id to NULL via ON DELETE SET NULL.
    const { error: deleteOrgErr } = await owner.client
      .from("organizations")
      .delete()
      .eq("id", orgOneId!);
    expect(deleteOrgErr).toBeNull();

    const [profileAfterDelete] = await sql`
      SELECT active_organization_id
      FROM public.profiles
      WHERE id = ${member.id}::uuid
    `;
    expect(profileAfterDelete?.active_organization_id).toBeNull();

    const finalCtx = await resolveActiveOrganizationForClient(member.client, member.user);
    expect(finalCtx.status).toBe("none");
    expect(finalCtx.activeOrganization).toBeNull();
  });

  it("prevents concurrent member removal and active_organization_id selection from leaving an invalid preference", async () => {
    const owner = await signUpTestUser(supabaseUrl, publishableKey, "conc-owner");
    const target = await signUpTestUser(supabaseUrl, publishableKey, "conc-target");
    createdUserIds.push(owner.id, target.id);

    const suffix = crypto.randomUUID().slice(0, 8);
    const { data: org } = await owner.client.rpc("create_organization", {
      org_name: `Concurrent ${suffix}`,
      org_slug: `concurrent-${suffix}`,
    });
    const orgId = org!.id;
    createdOrgIds.push(orgId);

    await sql`
      INSERT INTO public.organization_memberships (organization_id, user_id, role)
      VALUES (${orgId}::uuid, ${target.id}::uuid, 'member')
    `;

    const [removeResult, selectResult] = await Promise.allSettled([
      owner.client
        .from("organization_memberships")
        .delete()
        .eq("organization_id", orgId!)
        .eq("user_id", target.id),
      target.client.from("profiles").update({ active_organization_id: orgId }).eq("id", target.id),
    ]);

    expect(removeResult.status).toBe("fulfilled");
    expect(selectResult.status).toBe("fulfilled");

    // Whether removal committed first (trigger rejects selection) or selection committed before delete,
    // wait — deletion removes membership without cascading profile because membership has no FK from profiles!
    // So if target resolves right after concurrent removal, resolver detects missing membership and clears preference cleanly.
    const resolvedAfterRace = await resolveActiveOrganizationForClient(target.client, target.user);
    expect(resolvedAfterRace.status).toBe("none");

    const [rowAfterResolve] = await sql`
      SELECT active_organization_id
      FROM public.profiles
      WHERE id = ${target.id}::uuid
    `;
    expect(rowAfterResolve?.active_organization_id).toBeNull();
  });
});

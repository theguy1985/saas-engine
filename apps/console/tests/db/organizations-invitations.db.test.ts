import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sendOrganizationInvitationEmail } from "@/lib/email/invitations";
import { getPublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";
import { generateInvitationToken } from "@/lib/organizations/tokens";
import type { Database } from "@/types/database.types";

const ENV_LOCAL_PATH = path.resolve(import.meta.dirname, "../../.env.local");
if (fs.existsSync(ENV_LOCAL_PATH)) {
  process.loadEnvFile(ENV_LOCAL_PATH);
}

const MAILPIT_API_URL = "http://127.0.0.1:54324/api/v1";

interface MailpitListResponse {
  messages?: Array<{
    ID: string;
    To?: Array<{ Address?: string }>;
  }>;
}

interface MailpitMessageResponse {
  Text?: string;
  HTML?: string;
}

interface TestAccount {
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

async function signUpTestAccount(
  url: string,
  publishableKey: string,
  label: string,
  displayName: string,
): Promise<TestAccount> {
  const client = createStatelessClient(url, publishableKey);
  const suffix = crypto.randomUUID().slice(0, 8);
  const email = `org-test-${label}-${suffix}@example.com`;
  const password = `TestPass!${crypto.randomUUID()}`;

  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { data: { display_name: displayName } },
  });

  if (error || !data.user || !data.session) {
    throw new Error(`Failed to sign up ${label}: ${error?.message ?? "missing session"}`);
  }

  return { id: data.user.id, email, client };
}

async function waitForInvitationEmailInMailpit(recipientEmail: string): Promise<string> {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT_API_URL}/messages`);
    if (res.ok) {
      const json = (await res.json()) as MailpitListResponse;
      const match = json.messages?.find((msg) =>
        msg.To?.some((addr) => addr.Address?.toLowerCase() === recipientEmail.toLowerCase()),
      );
      if (match) {
        const msgRes = await fetch(`${MAILPIT_API_URL}/message/${match.ID}`);
        if (msgRes.ok) {
          const bodyJson = (await msgRes.json()) as MailpitMessageResponse;
          return `${bodyJson.Text ?? ""}\n${bodyJson.HTML ?? ""}`;
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for invitation email in Mailpit for ${recipientEmail}`);
}

describe("Milestone 02.3 — Organizations, Scoped Member Profiles & Invitations", () => {
  let sql: postgres.Sql;
  let supabaseUrl: string;
  let publishableKey: string;
  let anonClient: SupabaseClient<Database>;
  let ownerUser: TestAccount;
  let adminCandidate: TestAccount;
  let memberCandidate: TestAccount;
  let outsiderUser: TestAccount;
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
    sql = postgres(serverEnv.databaseUrl, { max: 4, connect_timeout: 5 });
    anonClient = createStatelessClient(supabaseUrl, publishableKey);

    ownerUser = await signUpTestAccount(supabaseUrl, publishableKey, "owner", "Olivia Owner");
    createdUserIds.push(ownerUser.id);

    adminCandidate = await signUpTestAccount(supabaseUrl, publishableKey, "admin", "Adam Admin");
    createdUserIds.push(adminCandidate.id);

    memberCandidate = await signUpTestAccount(supabaseUrl, publishableKey, "member", "Mia Member");
    createdUserIds.push(memberCandidate.id);

    outsiderUser = await signUpTestAccount(
      supabaseUrl,
      publishableKey,
      "outsider",
      "Owen Outsider",
    );
    createdUserIds.push(outsiderUser.id);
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

  it("enforces invitation table RLS, token_hash column exclusion, and slug availability RPC", async () => {
    const slug = `sec-org-${crypto.randomUUID().slice(0, 8)}`;

    // Slug availability RPC fails closed for anon and reports true before creation.
    const anonAvail = await anonClient.rpc("is_organization_slug_available", {
      candidate_slug: slug,
    });
    expect(anonAvail.error).not.toBeNull();

    const availBefore = await ownerUser.client.rpc("is_organization_slug_available", {
      candidate_slug: slug,
    });
    expect(availBefore.error).toBeNull();
    expect(availBefore.data).toBe(true);

    // Create org via authoritative RPC.
    const { data: org, error: createErr } = await ownerUser.client.rpc("create_organization", {
      org_name: "Security Org",
      org_slug: slug,
    });
    expect(createErr).toBeNull();
    expect(org).not.toBeNull();
    createdOrgIds.push(org!.id);

    const availAfter = await ownerUser.client.rpc("is_organization_slug_available", {
      candidate_slug: slug,
    });
    expect(availAfter.data).toBe(false);

    // Outsider cannot see Security Org.
    const { data: outsiderOrgs } = await outsiderUser.client
      .from("organizations")
      .select("id")
      .eq("id", org!.id);
    expect(outsiderOrgs).toEqual([]);

    // token_hash column is never readable via normal client SELECT * or SELECT token_hash.
    const selectStar = await ownerUser.client.from("organization_invitations").select("*");
    expect(selectStar.error).not.toBeNull();

    const selectHash = await ownerUser.client
      .from("organization_invitations")
      .select("id, token_hash");
    expect(selectHash.error).not.toBeNull();
  });

  it("delivers invitation via Mailpit, supports atomic acceptance, and blocks wrong-email and replay", async () => {
    const slug = `invite-flow-${crypto.randomUUID().slice(0, 8)}`;
    const { data: org, error: createErr } = await ownerUser.client.rpc("create_organization", {
      org_name: "Invite Flow Corp",
      org_slug: slug,
    });
    expect(createErr).toBeNull();
    createdOrgIds.push(org!.id);

    const { rawToken, tokenHash } = generateInvitationToken();

    // Owner cannot invite someone directly as 'owner'.
    const ownerInviteAttempt = await ownerUser.client.rpc("create_organization_invitation", {
      target_organization_id: org!.id,
      invitee_email: adminCandidate.email,
      invitee_role: "owner",
      token_hash_input: tokenHash,
    });
    expect(ownerInviteAttempt.error).not.toBeNull();

    // Owner invites adminCandidate as 'admin'.
    const { data: createdRows, error: inviteErr } = await ownerUser.client.rpc(
      "create_organization_invitation",
      {
        target_organization_id: org!.id,
        invitee_email: adminCandidate.email.toUpperCase(),
        invitee_role: "admin",
        token_hash_input: tokenHash,
      },
    );
    expect(inviteErr).toBeNull();
    expect(createdRows).toHaveLength(1);
    expect(createdRows?.[0]?.email).toBe(adminCandidate.email.toLowerCase());

    // Duplicate pending invitation for same org + email is rejected.
    const { tokenHash: dupHash } = generateInvitationToken();
    const dupInvite = await ownerUser.client.rpc("create_organization_invitation", {
      target_organization_id: org!.id,
      invitee_email: adminCandidate.email,
      invitee_role: "member",
      token_hash_input: dupHash,
    });
    expect(dupInvite.error).not.toBeNull();

    // Deliver email via server-only transport and verify it lands in Mailpit.
    const acceptUrl = `http://localhost:3000/invitations/accept?token=${encodeURIComponent(rawToken)}`;
    const delivery = await sendOrganizationInvitationEmail({
      to: adminCandidate.email,
      organizationName: org!.name,
      organizationSlug: org!.slug,
      role: "admin",
      acceptUrl,
      expiresAt: createdRows![0]!.expires_at,
    });
    expect(delivery.delivered).toBe(true);
    expect(delivery.transport).toBe("mailpit");

    const emailBody = await waitForInvitationEmailInMailpit(adminCandidate.email);
    expect(emailBody).toContain(rawToken);
    expect(emailBody).toContain("Invite Flow Corp");

    // Unauthorized user (outsider) preview hides org metadata and acceptance fails.
    const outsiderPreview = await outsiderUser.client.rpc("get_organization_invitation_preview", {
      token_hash_input: tokenHash,
    });
    expect(outsiderPreview.error).toBeNull();
    expect(outsiderPreview.data?.[0]?.email_matches).toBe(false);
    expect(outsiderPreview.data?.[0]?.organization_name).toBeNull();

    const wrongEmailAccept = await outsiderUser.client.rpc("accept_organization_invitation", {
      token_hash_input: tokenHash,
    });
    expect(wrongEmailAccept.error).not.toBeNull();
    expect(wrongEmailAccept.error?.message).toMatch(/does not match/i);

    // Matching user sees preview and accepts atomically.
    const validPreview = await adminCandidate.client.rpc("get_organization_invitation_preview", {
      token_hash_input: tokenHash,
    });
    expect(validPreview.error).toBeNull();
    expect(validPreview.data?.[0]?.email_matches).toBe(true);
    expect(validPreview.data?.[0]?.organization_name).toBe("Invite Flow Corp");
    expect(validPreview.data?.[0]?.effective_status).toBe("pending");

    const accepted = await adminCandidate.client.rpc("accept_organization_invitation", {
      token_hash_input: tokenHash,
    });
    expect(accepted.error).toBeNull();
    expect(accepted.data).toEqual([
      {
        organization_id: org!.id,
        organization_slug: slug,
        role: "admin",
      },
    ]);

    // Invitation replay is blocked.
    const replay = await adminCandidate.client.rpc("accept_organization_invitation", {
      token_hash_input: tokenHash,
    });
    expect(replay.error).not.toBeNull();
    expect(replay.error?.message).toMatch(/already been accepted/i);

    // Inviting an already-existing member is blocked.
    const { tokenHash: existingMemberHash } = generateInvitationToken();
    const inviteExisting = await ownerUser.client.rpc("create_organization_invitation", {
      target_organization_id: org!.id,
      invitee_email: adminCandidate.email,
      invitee_role: "member",
      token_hash_input: existingMemberHash,
    });
    expect(inviteExisting.error).not.toBeNull();
  });

  it("rejects expired and revoked invitations and allows re-inviting afterwards", async () => {
    const slug = `exp-rev-${crypto.randomUUID().slice(0, 8)}`;
    const { data: org, error: createErr } = await ownerUser.client.rpc("create_organization", {
      org_name: "Expiry & Revoke Org",
      org_slug: slug,
    });
    expect(createErr).toBeNull();
    createdOrgIds.push(org!.id);

    // 1. Expired invitation rejection + clean re-invite.
    const { tokenHash: expiredHash } = generateInvitationToken();
    const { data: inv1 } = await ownerUser.client.rpc("create_organization_invitation", {
      target_organization_id: org!.id,
      invitee_email: memberCandidate.email,
      invitee_role: "member",
      token_hash_input: expiredHash,
    });
    const inv1Id = inv1![0]!.id;

    // Backdate expiry in PostgreSQL to simulate natural expiration.
    await sql`
      UPDATE public.organization_invitations
      SET created_at = now() - interval '10 days',
          expires_at = now() - interval '1 hour'
      WHERE id = ${inv1Id}::uuid
    `;

    const expiredPreview = await memberCandidate.client.rpc("get_organization_invitation_preview", {
      token_hash_input: expiredHash,
    });
    expect(expiredPreview.data?.[0]?.effective_status).toBe("expired");

    const expiredAccept = await memberCandidate.client.rpc("accept_organization_invitation", {
      token_hash_input: expiredHash,
    });
    expect(expiredAccept.error).not.toBeNull();
    expect(expiredAccept.error?.message).toMatch(/expired/i);

    // Re-inviting after expiration succeeds because stale expired pending row is marked 'expired'.
    const { tokenHash: revokedHash } = generateInvitationToken();
    const { data: inv2, error: reinviteErr } = await ownerUser.client.rpc(
      "create_organization_invitation",
      {
        target_organization_id: org!.id,
        invitee_email: memberCandidate.email,
        invitee_role: "member",
        token_hash_input: revokedHash,
      },
    );
    expect(reinviteErr).toBeNull();

    // 2. Revoked invitation rejection.
    const revokeRes = await ownerUser.client.rpc("revoke_organization_invitation", {
      target_invitation_id: inv2![0]!.id,
    });
    expect(revokeRes.error).toBeNull();
    expect(revokeRes.data?.[0]?.status).toBe("revoked");

    const revokedAccept = await memberCandidate.client.rpc("accept_organization_invitation", {
      token_hash_input: revokedHash,
    });
    expect(revokedAccept.error).not.toBeNull();
    expect(revokedAccept.error?.message).toMatch(/revoked/i);
  });

  it("enforces scoped teammate profile projection, role restrictions, and last-owner protection", async () => {
    const slug = `roles-proj-${crypto.randomUUID().slice(0, 8)}`;
    const { data: org, error: createErr } = await ownerUser.client.rpc("create_organization", {
      org_name: "Roles Projection Org",
      org_slug: slug,
    });
    expect(createErr).toBeNull();
    createdOrgIds.push(org!.id);

    // Add adminCandidate as 'admin' and memberCandidate as 'member' via invitation flow.
    const { tokenHash: adminHash } = generateInvitationToken();
    await ownerUser.client.rpc("create_organization_invitation", {
      target_organization_id: org!.id,
      invitee_email: adminCandidate.email,
      invitee_role: "admin",
      token_hash_input: adminHash,
    });
    await adminCandidate.client.rpc("accept_organization_invitation", {
      token_hash_input: adminHash,
    });

    // Admin CANNOT invite another 'admin', but CAN invite a 'member'.
    const { tokenHash: adminInviteAdminHash } = generateInvitationToken();
    const adminInviteAdmin = await adminCandidate.client.rpc("create_organization_invitation", {
      target_organization_id: org!.id,
      invitee_email: memberCandidate.email,
      invitee_role: "admin",
      token_hash_input: adminInviteAdminHash,
    });
    expect(adminInviteAdmin.error).not.toBeNull();

    const { tokenHash: memberHash } = generateInvitationToken();
    const adminInviteMember = await adminCandidate.client.rpc("create_organization_invitation", {
      target_organization_id: org!.id,
      invitee_email: memberCandidate.email,
      invitee_role: "member",
      token_hash_input: memberHash,
    });
    expect(adminInviteMember.error).toBeNull();
    await memberCandidate.client.rpc("accept_organization_invitation", {
      token_hash_input: memberHash,
    });

    // Scoped teammate projection works for org members and returns only permitted fields.
    const { data: membersForMember, error: projErr } = await memberCandidate.client.rpc(
      "get_organization_members",
      { target_organization_id: org!.id },
    );
    expect(projErr).toBeNull();
    expect(membersForMember).toHaveLength(3);
    expect(Object.keys(membersForMember![0]!).sort()).toEqual([
      "avatar_url",
      "display_name",
      "joined_at",
      "role",
      "user_id",
    ]);

    // Global public.profiles RLS remains strictly self-only.
    const { data: directProfiles } = await memberCandidate.client.from("profiles").select("id");
    expect(directProfiles).toEqual([{ id: memberCandidate.id }]);

    // Outsider cannot call get_organization_members (prevents user enumeration).
    const outsiderProj = await outsiderUser.client.rpc("get_organization_members", {
      target_organization_id: org!.id,
    });
    expect(outsiderProj.error).not.toBeNull();

    // Member cannot read organization_invitations or invite others.
    const memberReadInvites = await memberCandidate.client
      .from("organization_invitations")
      .select("id, email");
    expect(memberReadInvites.data).toEqual([]);

    const { tokenHash: memberInviteHash } = generateInvitationToken();
    const memberTryInvite = await memberCandidate.client.rpc("create_organization_invitation", {
      target_organization_id: org!.id,
      invitee_email: outsiderUser.email,
      invitee_role: "member",
      token_hash_input: memberInviteHash,
    });
    expect(memberTryInvite.error).not.toBeNull();

    // Owner promotes memberCandidate -> admin, then demotes back -> member.
    const promoteRes = await ownerUser.client
      .from("organization_memberships")
      .update({ role: "admin" })
      .eq("organization_id", org!.id)
      .eq("user_id", memberCandidate.id)
      .select("role")
      .single();
    expect(promoteRes.error).toBeNull();
    expect(promoteRes.data?.role).toBe("admin");

    const demoteRes = await ownerUser.client
      .from("organization_memberships")
      .update({ role: "member" })
      .eq("organization_id", org!.id)
      .eq("user_id", memberCandidate.id)
      .select("role")
      .single();
    expect(demoteRes.error).toBeNull();
    expect(demoteRes.data?.role).toBe("member");

    // Member leaves voluntarily; last owner cannot leave or demote self.
    const memberLeave = await memberCandidate.client
      .from("organization_memberships")
      .delete()
      .eq("organization_id", org!.id)
      .eq("user_id", memberCandidate.id)
      .select("id");
    expect(memberLeave.error).toBeNull();
    expect(memberLeave.data).toHaveLength(1);

    const lastOwnerLeave = await ownerUser.client
      .from("organization_memberships")
      .delete()
      .eq("organization_id", org!.id)
      .eq("user_id", ownerUser.id);
    expect(lastOwnerLeave.error).not.toBeNull();
    expect(lastOwnerLeave.error?.message).toMatch(/last owner/i);
  });
});

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as authCallbackGet } from "@/app/auth/callback/route";

vi.mock("next/headers", () => {
  const store = new Map<string, string>();
  return {
    cookies: async () => ({
      getAll: () => Array.from(store.entries()).map(([name, value]) => ({ name, value })),
      set: (name: string, value: string) => {
        if (value === "") {
          store.delete(name);
        } else {
          store.set(name, value);
        }
      },
    }),
  };
});
import { mapSignInError, mapSignUpError } from "@/lib/auth/errors";
import { getPublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";
import { updateSupabaseSession } from "@/lib/supabase/proxy";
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
    Subject?: string;
  }>;
}

interface MailpitMessageResponse {
  HTML?: string;
  Text?: string;
}

function createStatelessClient(url: string, publishableKey: string): SupabaseClient<Database> {
  return createClient<Database>(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

async function waitForRecoveryLinkFromMailpit(recipientEmail: string): Promise<string> {
  const deadline = Date.now() + 10_000;

  while (Date.now() < deadline) {
    const listRes = await fetch(`${MAILPIT_API_URL}/messages`);
    if (listRes.ok) {
      const listJson = (await listRes.json()) as MailpitListResponse;
      const match = listJson.messages?.find((msg) =>
        msg.To?.some((addr) => addr.Address?.toLowerCase() === recipientEmail.toLowerCase()),
      );

      if (match) {
        const msgRes = await fetch(`${MAILPIT_API_URL}/message/${match.ID}`);
        if (msgRes.ok) {
          const msgJson = (await msgRes.json()) as MailpitMessageResponse;
          const body = `${msgJson.Text ?? ""}\n${msgJson.HTML ?? ""}`;
          const urlMatch = body.match(/https?:\/\/[^\s"'<>]+verify[^\s"'<>]*/i);
          if (urlMatch?.[0]) {
            return urlMatch[0].replace(/&amp;/g, "&");
          }
        }
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  throw new Error(`Timed out waiting for recovery email in Mailpit for ${recipientEmail}`);
}

describe("Milestone 02.2 — Supabase Authentication, Session Refresh & Profiles Integration", () => {
  let sql: postgres.Sql;
  let supabaseUrl: string;
  let publishableKey: string;
  const createdUserIds: string[] = [];

  beforeAll(() => {
    const publicEnv = getPublicEnv({ requireSupabase: true });
    const serverEnv = getServerEnv({ requireDatabase: true });

    if (!publicEnv.supabase.url || !publicEnv.supabase.publishableKey || !serverEnv.databaseUrl) {
      throw new Error("Supabase URL, publishable key, and DATABASE_URL must be configured.");
    }

    supabaseUrl = publicEnv.supabase.url;
    publishableKey = publicEnv.supabase.publishableKey;
    sql = postgres(serverEnv.databaseUrl, { max: 3, connect_timeout: 5 });
  });

  afterAll(async () => {
    if (sql) {
      try {
        if (createdUserIds.length > 0) {
          await sql`DELETE FROM auth.users WHERE id = ANY(${createdUserIds}::uuid[])`;
        }
      } finally {
        await sql.end({ timeout: 5 });
      }
    }
  });

  it("registers users, auto-provisions profiles via DB trigger, and rejects duplicate registration safely", async () => {
    const client = createStatelessClient(supabaseUrl, publishableKey);
    const suffix = crypto.randomUUID().slice(0, 8);
    const email = `auth-reg-${suffix}@example.com`;
    const password = "StrongPassword123";

    const { data, error } = await client.auth.signUp({
      email,
      password,
      options: {
        // Attempt to sneak an unauthorized role into editable user metadata.
        data: {
          display_name: "Milestone Tester",
          role: "owner",
          organization_role: "owner",
        },
      },
    });

    expect(error).toBeNull();
    expect(data.user).not.toBeNull();
    const userId = data.user!.id;
    createdUserIds.push(userId);

    // Profile must be created automatically by the existing on_auth_user_created DB trigger.
    const [profile] = await sql<Array<{ id: string; display_name: string | null }>>`
      SELECT id, display_name FROM public.profiles WHERE id = ${userId}::uuid
    `;
    expect(profile).toEqual({
      id: userId,
      display_name: "Milestone Tester",
    });

    // Metadata role claims must never grant organization memberships.
    const memberships = await sql<Array<{ id: string }>>`
      SELECT id FROM public.organization_memberships WHERE user_id = ${userId}::uuid
    `;
    expect(memberships).toEqual([]);

    // Duplicate registration fails with a safely mapped error.
    const duplicate = await client.auth.signUp({
      email,
      password,
    });
    expect(duplicate.error).not.toBeNull();
    expect(mapSignUpError(duplicate.error)).toContain("already exists");
  });

  it("supports sign-in, session refresh, sign-out, profile isolation, and SSR proxy protection", async () => {
    const clientA = createStatelessClient(supabaseUrl, publishableKey);
    const clientB = createStatelessClient(supabaseUrl, publishableKey);
    const suffix = crypto.randomUUID().slice(0, 8);

    const emailA = `auth-a-${suffix}@example.com`;
    const emailB = `auth-b-${suffix}@example.com`;
    const password = "ValidPassword123";

    const signUpA = await clientA.auth.signUp({
      email: emailA,
      password,
      options: { data: { display_name: "User A" } },
    });
    expect(signUpA.error).toBeNull();
    const userAId = signUpA.data.user!.id;
    createdUserIds.push(userAId);

    const signUpB = await clientB.auth.signUp({
      email: emailB,
      password,
      options: { data: { display_name: "User B" } },
    });
    expect(signUpB.error).toBeNull();
    const userBId = signUpB.data.user!.id;
    createdUserIds.push(userBId);

    // Invalid sign-in returns generic error without leaking internals.
    const invalidSignIn = await clientA.auth.signInWithPassword({
      email: emailA,
      password: "WrongPassword123",
    });
    expect(invalidSignIn.error).not.toBeNull();
    expect(mapSignInError(invalidSignIn.error)).toBe(
      "Invalid email or password, or your email address is not confirmed yet.",
    );

    // Sign in via SSR server client to capture real @supabase/ssr session cookies.
    const cookieJar = new Map<string, string>();
    const ssrClient = createServerClient<Database>(supabaseUrl, publishableKey, {
      cookies: {
        getAll() {
          return Array.from(cookieJar.entries()).map(([name, value]) => ({ name, value }));
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) {
            if (value === "") {
              cookieJar.delete(name);
            } else {
              cookieJar.set(name, value);
            }
          }
        },
      },
    });

    const signInRes = await ssrClient.auth.signInWithPassword({
      email: emailA,
      password,
    });
    expect(signInRes.error).toBeNull();
    expect(signInRes.data.session).not.toBeNull();
    expect(cookieJar.size).toBeGreaterThan(0);

    // Session persistence & server verification via getUser + refreshSession.
    const verifiedUser = await ssrClient.auth.getUser();
    expect(verifiedUser.error).toBeNull();
    expect(verifiedUser.data.user?.id).toBe(userAId);

    const refreshed = await ssrClient.auth.refreshSession();
    expect(refreshed.error).toBeNull();
    expect(refreshed.data.session?.access_token).toBeDefined();

    // Proxy allows authenticated access to /dashboard and redirects authenticated users away from /auth/sign-in.
    const cookieHeader = Array.from(cookieJar.entries())
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");

    const authedDashboardReq = new NextRequest("http://localhost:3000/dashboard", {
      headers: { cookie: cookieHeader },
    });
    const authedDashboardRes = await updateSupabaseSession(authedDashboardReq);
    expect(authedDashboardRes.status).toBe(200);

    const authedSignInReq = new NextRequest(
      "http://localhost:3000/auth/sign-in?next=https://evil.example.com",
      {
        headers: { cookie: cookieHeader },
      },
    );
    const authedSignInRes = await updateSupabaseSession(authedSignInReq);
    expect(authedSignInRes.status).toBe(307);
    expect(authedSignInRes.headers.get("location")).toBe("http://localhost:3000/dashboard");

    // Unauthenticated request to /profile is redirected to /auth/sign-in preserving safe next path.
    const unauthProfileReq = new NextRequest("http://localhost:3000/profile");
    const unauthProfileRes = await updateSupabaseSession(unauthProfileReq);
    expect(unauthProfileRes.status).toBe(307);
    expect(unauthProfileRes.headers.get("location")).toBe(
      "http://localhost:3000/auth/sign-in?next=%2Fprofile",
    );

    // Profile retrieval & permitted update via authenticated user client.
    const { data: updatedProfile, error: updateErr } = await clientA
      .from("profiles")
      .update({ display_name: "Alice Updated", avatar_url: "https://example.com/alice.png" })
      .eq("id", userAId)
      .select("id, display_name, avatar_url")
      .single();
    expect(updateErr).toBeNull();
    expect(updatedProfile).toEqual({
      id: userAId,
      display_name: "Alice Updated",
      avatar_url: "https://example.com/alice.png",
    });

    // Security: User A cannot update User B's profile or change their own profile ID.
    const { data: crossProfileUpdate } = await clientA
      .from("profiles")
      .update({ display_name: "Tampered" })
      .eq("id", userBId)
      .select("id");
    expect(crossProfileUpdate).toEqual([]);

    const { error: idMutationErr } = await clientA
      .from("profiles")
      .update({ id: userBId })
      .eq("id", userAId);
    expect(idMutationErr).not.toBeNull();

    // Sign-out clears SSR cookies and invalidates the session.
    const signOutRes = await ssrClient.auth.signOut();
    expect(signOutRes.error).toBeNull();
    const afterSignOut = await ssrClient.auth.getUser();
    expect(afterSignOut.data.user).toBeNull();
  });

  it("handles real password recovery flow via Mailpit and rejects invalid callback codes/open redirects", async () => {
    const client = createStatelessClient(supabaseUrl, publishableKey);
    const suffix = crypto.randomUUID().slice(0, 8);
    const email = `auth-recovery-${suffix}@example.com`;
    const initialPassword = "InitialPassword123";
    const nextPassword = "RecoveredPassword123";

    const signUp = await client.auth.signUp({
      email,
      password: initialPassword,
      options: { data: { display_name: "Recovery User" } },
    });
    expect(signUp.error).toBeNull();
    createdUserIds.push(signUp.data.user!.id);

    // 1. Callback route fails closed on missing/invalid code or token_hash and blocks open redirects.
    const missingRes = await authCallbackGet(
      new NextRequest("http://localhost:3000/auth/callback?next=https://evil.com"),
    );
    expect(missingRes.status).toBe(307);
    expect(missingRes.headers.get("location")).toBe(
      "http://localhost:3000/auth/error?reason=missing_parameters",
    );

    const badCodeRes = await authCallbackGet(
      new NextRequest("http://localhost:3000/auth/callback?code=invalid-code&next=//evil.com"),
    );
    expect(badCodeRes.status).toBe(307);
    expect(badCodeRes.headers.get("location")).toBe(
      "http://localhost:3000/auth/error?reason=expired_or_invalid",
    );

    // 2. Request a real recovery link and retrieve it from local Mailpit.
    const { error: recoveryReqErr } = await client.auth.resetPasswordForEmail(email, {
      redirectTo: "http://localhost:3000/auth/callback?next=/auth/reset-password",
    });
    expect(recoveryReqErr).toBeNull();

    const verifyUrlString = await waitForRecoveryLinkFromMailpit(email);
    const verifyUrl = new URL(verifyUrlString);
    const token = verifyUrl.searchParams.get("token");
    expect(token).toBeTruthy();

    // Follow GoTrue's verify endpoint without auto-following the final redirect to extract recovery tokens/code.
    const verifyResponse = await fetch(verifyUrl.toString(), { redirect: "manual" });
    expect([302, 303]).toContain(verifyResponse.status);
    const redirectLocation = verifyResponse.headers.get("location");
    expect(redirectLocation).toBeTruthy();

    const parsedRedirect = new URL(redirectLocation!);
    const hashParams = new URLSearchParams(parsedRedirect.hash.replace(/^#/, ""));
    const accessToken = hashParams.get("access_token");
    const refreshToken = hashParams.get("refresh_token");
    const authCode = parsedRedirect.searchParams.get("code");

    const recoveryClient = createStatelessClient(supabaseUrl, publishableKey);
    if (accessToken && refreshToken) {
      const { error: setSessionErr } = await recoveryClient.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      expect(setSessionErr).toBeNull();
    } else if (authCode) {
      const { error: exchangeErr } = await recoveryClient.auth.exchangeCodeForSession(authCode);
      expect(exchangeErr).toBeNull();
    } else {
      throw new Error(`Unexpected GoTrue recovery redirect format: ${redirectLocation}`);
    }

    const { error: updatePwErr } = await recoveryClient.auth.updateUser({
      password: nextPassword,
    });
    expect(updatePwErr).toBeNull();

    // Old password must fail; new password must succeed.
    const oldSignIn = await createStatelessClient(
      supabaseUrl,
      publishableKey,
    ).auth.signInWithPassword({
      email,
      password: initialPassword,
    });
    expect(oldSignIn.error).not.toBeNull();

    const newSignIn = await createStatelessClient(
      supabaseUrl,
      publishableKey,
    ).auth.signInWithPassword({
      email,
      password: nextPassword,
    });
    expect(newSignIn.error).toBeNull();
    expect(newSignIn.data.user?.email).toBe(email);
  });
});

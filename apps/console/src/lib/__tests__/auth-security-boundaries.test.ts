import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { updateSupabaseSession } from "../supabase/proxy";

const ORIGINAL_ENV = { ...process.env };

function restoreEnv(): void {
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, ORIGINAL_ENV);
}

describe("Authentication & browser security boundaries", () => {
  afterEach(() => {
    restoreEnv();
    vi.restoreAllMocks();
  });

  it("redirects unauthenticated requests for protected routes even when Supabase is unconfigured", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVER_URL;

    const protectedReq = new NextRequest("http://localhost:3000/dashboard?tab=overview");
    const protectedRes = await updateSupabaseSession(protectedReq);

    expect(protectedRes.status).toBe(307);
    expect(protectedRes.headers.get("location")).toBe(
      "http://localhost:3000/auth/sign-in?next=%2Fdashboard%3Ftab%3Doverview",
    );

    const publicReq = new NextRequest("http://localhost:3000/status");
    const publicRes = await updateSupabaseSession(publicReq);
    expect(publicRes.status).toBe(200);
  });

  it("never calls Supabase Auth on public routes when no auth cookie is present", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";

    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const publicReq = new NextRequest("http://localhost:3000/auth/sign-in");
    const publicRes = await updateSupabaseSession(publicReq);
    expect(publicRes.status).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("never exposes SUPABASE_SERVICE_ROLE_KEY or server-only modules in browser-reachable client code", () => {
    const srcRoot = path.resolve(import.meta.dirname, "../..");
    const clientFiles = [
      path.join(srcRoot, "lib/env.ts"),
      path.join(srcRoot, "lib/supabase/client.ts"),
      path.join(srcRoot, "components/console-shell.tsx"),
      path.join(srcRoot, "components/organizations/organization-switcher.tsx"),
      path.join(srcRoot, "components/projects/create-project-form.tsx"),
      path.join(srcRoot, "components/projects/project-settings-form.tsx"),
      path.join(srcRoot, "components/projects/project-status-controls.tsx"),
      path.join(srcRoot, "components/auth/sign-in-form.tsx"),
      path.join(srcRoot, "components/auth/sign-up-form.tsx"),
      path.join(srcRoot, "components/auth/forgot-password-form.tsx"),
      path.join(srcRoot, "components/auth/reset-password-form.tsx"),
      path.join(srcRoot, "components/profiles/profile-form.tsx"),
      path.join(srcRoot, "components/platform-admin/bootstrap-admin-form.tsx"),
      path.join(srcRoot, "components/platform-admin/catalog-product-form.tsx"),
      path.join(srcRoot, "components/platform-admin/org-access-controls.tsx"),
      path.join(srcRoot, "components/platform-admin/admin-management-panel.tsx"),
    ];

    for (const filePath of clientFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(content).not.toContain("PLATFORM_ADMIN_EMAIL_ALLOWLIST");
      expect(content).not.toContain("env.server");
      expect(content).not.toContain("supabase/server");
      expect(content).not.toContain("admin.server");
    }
  });
});

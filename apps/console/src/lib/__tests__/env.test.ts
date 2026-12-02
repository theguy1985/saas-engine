import { describe, expect, it } from "vitest";
import { EnvValidationError, parsePublicEnv } from "../env";

describe("parsePublicEnv", () => {
  it("applies safe defaults and marks Supabase as not configured when omitted", () => {
    const env = parsePublicEnv({});

    expect(env).toEqual({
      nodeEnv: "development",
      appName: "SaaS Engine",
      appUrl: "http://localhost:3000",
      supabase: {
        configured: false,
        url: null,
        publishableKey: null,
      },
    });
  });

  it("treats empty string variables from template files as unset", () => {
    const env = parsePublicEnv({
      NODE_ENV: "",
      NEXT_PUBLIC_APP_NAME: "   ",
      NEXT_PUBLIC_APP_URL: "",
      NEXT_PUBLIC_SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
    });

    expect(env.appName).toBe("SaaS Engine");
    expect(env.appUrl).toBe("http://localhost:3000");
    expect(env.supabase.configured).toBe(false);
  });

  it("accepts a valid Supabase URL and publishable key", () => {
    const env = parsePublicEnv({
      NODE_ENV: "production",
      NEXT_PUBLIC_APP_NAME: "SaaS Engine Prod",
      NEXT_PUBLIC_APP_URL: "https://console.example.com",
      NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_key",
    });

    expect(env.nodeEnv).toBe("production");
    expect(env.supabase).toEqual({
      configured: true,
      url: "https://project.supabase.co",
      publishableKey: "sb_publishable_test_key",
    });
  });

  it("prefers publishable key over legacy anon key when both are provided", () => {
    const env = parsePublicEnv({
      NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_preferred",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon_legacy_key",
    });

    expect(env.supabase.publishableKey).toBe("sb_publishable_preferred");
  });

  it("supports legacy NEXT_PUBLIC_SUPABASE_ANON_KEY when publishable key is absent", () => {
    const env = parsePublicEnv({
      NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon_legacy_key",
    });

    expect(env.supabase.configured).toBe(true);
    expect(env.supabase.publishableKey).toBe("anon_legacy_key");
  });

  it("fails clearly when NEXT_PUBLIC_SUPABASE_URL is set without a key", () => {
    expect(() =>
      parsePublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
      }),
    ).toThrowError(EnvValidationError);
  });

  it("fails clearly when a Supabase key is set without NEXT_PUBLIC_SUPABASE_URL", () => {
    expect(() =>
      parsePublicEnv({
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_key",
      }),
    ).toThrowError(EnvValidationError);
  });

  it("rejects non-HTTP(S) protocols for app and Supabase URLs", () => {
    expect(() =>
      parsePublicEnv({
        NEXT_PUBLIC_APP_URL: "ftp://console.example.com",
      }),
    ).toThrowError(EnvValidationError);

    expect(() =>
      parsePublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: "javascript:alert(1)",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_key",
      }),
    ).toThrowError(EnvValidationError);

    expect(() =>
      parsePublicEnv({
        NEXT_PUBLIC_APP_URL: "file:///etc/passwd",
      }),
    ).toThrowError(EnvValidationError);
  });

  it("enforces strict production requirements when strict mode is enabled", () => {
    expect(() =>
      parsePublicEnv(
        {
          NODE_ENV: "production",
        },
        { strict: true },
      ),
    ).toThrowError(EnvValidationError);

    const validStrictProd = parsePublicEnv(
      {
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "https://console.example.com",
        NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_prod",
      },
      { strict: true },
    );

    expect(validStrictProd.supabase.configured).toBe(true);
  });

  it("fails clearly when requireSupabase is true and configuration is missing", () => {
    try {
      parsePublicEnv({}, { requireSupabase: true });
      expect.unreachable("Expected EnvValidationError to be thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      const validationError = error as EnvValidationError;
      expect(validationError.issues.map((i) => i.path)).toEqual([
        "NEXT_PUBLIC_SUPABASE_URL",
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      ]);
    }
  });

  it("keeps public env strictly separated from server-only fields", () => {
    const env = parsePublicEnv({
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      DATABASE_URL: "postgresql://postgres:secret@127.0.0.1:54322/postgres",
      SUPABASE_SERVICE_ROLE_KEY: "secret-service-role-key",
    });

    const serialized = JSON.stringify(env);
    expect(serialized).not.toContain("secret-service-role-key");
    expect(serialized).not.toContain("54322");
    expect(Object.keys(env)).toEqual(["nodeEnv", "appName", "appUrl", "supabase"]);
  });
});

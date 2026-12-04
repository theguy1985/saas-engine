import { afterEach, describe, expect, it } from "vitest";
import { EnvValidationError } from "../env";
import { parseServerEnv } from "../env.server";

describe("parseServerEnv", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it("validates server-only configuration without exposing raw service-role secrets", () => {
    const env = parseServerEnv({
      SUPABASE_SERVER_URL: "http://127.0.0.1:54321",
      DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
      SUPABASE_SERVICE_ROLE_KEY: "super-secret-service-role-key",
    });

    expect(env).toEqual({
      supabaseServerUrl: "http://127.0.0.1:54321",
      databaseUrl: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
      hasServiceRoleKey: true,
      strictMode: false,
      commercialTestFixtureRequested: false,
    });
    expect(JSON.stringify(env)).not.toContain("super-secret-service-role-key");
  });

  it("treats empty string server variables as unset", () => {
    const env = parseServerEnv({
      SUPABASE_SERVER_URL: "",
      DATABASE_URL: "   ",
      SUPABASE_SERVICE_ROLE_KEY: "",
    });

    expect(env).toEqual({
      supabaseServerUrl: null,
      databaseUrl: null,
      hasServiceRoleKey: false,
      strictMode: false,
      commercialTestFixtureRequested: false,
    });
  });

  it("rejects non-HTTP(S) SUPABASE_SERVER_URL and non-PostgreSQL DATABASE_URL schemes", () => {
    expect(() =>
      parseServerEnv({
        SUPABASE_SERVER_URL: "ftp://internal.supabase.local",
      }),
    ).toThrowError(EnvValidationError);

    expect(() =>
      parseServerEnv({
        DATABASE_URL: "https://example.com/not-postgres",
      }),
    ).toThrowError(EnvValidationError);

    expect(() =>
      parseServerEnv({
        DATABASE_URL: "mysql://user:pass@localhost:3306/db",
      }),
    ).toThrowError(EnvValidationError);
  });

  it("does not expose raw invalid secret/connection strings in EnvValidationError messages", () => {
    const sensitiveCandidate = "mysql://admin:very_secret_password_123@db.internal:3306/app";
    try {
      parseServerEnv({ DATABASE_URL: sensitiveCandidate });
      expect.unreachable("Expected EnvValidationError");
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      expect((error as Error).message).not.toContain("very_secret_password_123");
      expect((error as Error).message).not.toContain("db.internal");
    }
  });

  it("enforces DATABASE_URL in strict production mode", () => {
    expect(() =>
      parseServerEnv({
        NODE_ENV: "production",
        STRICT_ENV_VALIDATION: "true",
      }),
    ).toThrowError(EnvValidationError);
  });

  it("throws when accessed in a browser context", () => {
    (globalThis as { window?: unknown }).window = {};
    expect(() => parseServerEnv({})).toThrowError(
      "Server environment variables cannot be accessed in browser code.",
    );
  });
});

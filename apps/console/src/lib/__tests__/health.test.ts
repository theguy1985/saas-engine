import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as getHealthLivenessRoute } from "../../app/api/health/route";
import { GET as getHealthReadyRoute } from "../../app/api/health/ready/route";
import {
  computeReadinessStatus,
  getInternalDiagnostics,
  getLivenessStatus,
  getReadinessReport,
  probePostgresEndpointReachability,
} from "../supabase/health";

const ORIGINAL_ENV = { ...process.env };

function restoreEnv(): void {
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, ORIGINAL_ENV);
}

describe("Health liveness, readiness, and diagnostics", () => {
  afterEach(() => {
    restoreEnv();
    vi.restoreAllMocks();
  });

  it("returns minimal liveness payload with no infrastructure details", async () => {
    const liveness = getLivenessStatus();
    expect(liveness).toEqual({
      status: "ok",
      service: "saas-engine-console",
    });

    const response = await getHealthLivenessRoute();
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual({ status: "ok", service: "saas-engine-console" });
    expect(Object.keys(body)).toEqual(["status", "service"]);
  });

  it("computes readiness status across ready, degraded, and unhealthy combinations", () => {
    expect(
      computeReadinessStatus({ configuration: "ok", supabase_auth: "ok", database: "ok" }),
    ).toBe("ready");
    expect(
      computeReadinessStatus({
        configuration: "ok",
        supabase_auth: "ok",
        database: "not_configured",
      }),
    ).toBe("degraded");
    expect(
      computeReadinessStatus({
        configuration: "error",
        supabase_auth: "not_configured",
        database: "not_configured",
      }),
    ).toBe("unhealthy");
    expect(
      computeReadinessStatus({
        configuration: "ok",
        supabase_auth: "unreachable",
        database: "ok",
      }),
    ).toBe("unhealthy");
  });

  it("honestly reports degraded readiness when Supabase and database are unconfigured", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVER_URL;
    delete process.env.DATABASE_URL;

    const readiness = await getReadinessReport();
    expect(readiness).toEqual({
      status: "degraded",
      checks: {
        configuration: "ok",
        supabase_auth: "not_configured",
        database: "not_configured",
      },
    });

    const response = await getHealthReadyRoute(
      new Request("http://localhost:3000/api/health/ready"),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(["status", "checks"]);
  });

  it("returns 503 unhealthy when partial Supabase configuration fails validation", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const response = await getHealthReadyRoute(
      new Request("http://localhost:3000/api/health/ready"),
    );
    expect(response.status).toBe(503);
    const body = (await response.json()) as { status: string; checks: { configuration: string } };
    expect(body.status).toBe("unhealthy");
    expect(body.checks.configuration).toBe("error");
  });

  it("reports ready when both Supabase Auth API and database SELECT 1 succeed", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
    process.env.DATABASE_URL = "postgresql://postgres:secret_pw@127.0.0.1:54322/postgres";

    let capturedApiKey = "";
    const fakeFetch: typeof fetch = async (_input, init) => {
      capturedApiKey = new Headers(init?.headers).get("apikey") ?? "";
      return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
    };

    const fakeDbQuery = vi.fn(async () => {});

    const diagnostics = await getInternalDiagnostics({
      fetchImpl: fakeFetch,
      databaseQueryImpl: fakeDbQuery,
    });

    expect(capturedApiKey).toBe("sb_publishable_test");
    expect(fakeDbQuery).toHaveBeenCalledTimes(1);
    expect(diagnostics.readiness).toEqual({
      status: "ready",
      checks: {
        configuration: "ok",
        supabase_auth: "ok",
        database: "ok",
      },
    });
    expect(JSON.stringify(diagnostics)).not.toContain("secret_pw");
  });

  it("handles failed auth and database probes without leaking secrets in logs or output", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_secret_token";
    process.env.DATABASE_URL = "postgresql://postgres:super_secret_db_pw@db.internal:5432/prod";

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const fakeFetch: typeof fetch = async () => new Response(null, { status: 503 });
    const fakeDbQuery = async () => {
      throw new Error("password authentication failed for super_secret_db_pw");
    };

    const diagnostics = await getInternalDiagnostics({
      fetchImpl: fakeFetch,
      databaseQueryImpl: fakeDbQuery,
    });

    expect(diagnostics.readiness.status).toBe("unhealthy");
    expect(diagnostics.readiness.checks).toEqual({
      configuration: "ok",
      supabase_auth: "error",
      database: "error",
    });

    const serializedDiagnostics = JSON.stringify(diagnostics);
    expect(serializedDiagnostics).not.toContain("super_secret_db_pw");
    expect(serializedDiagnostics).not.toContain("sb_publishable_secret_token");
    expect(serializedDiagnostics).not.toContain("db.internal");

    const loggedText = JSON.stringify(warnSpy.mock.calls);
    expect(loggedText).not.toContain("super_secret_db_pw");
    expect(loggedText).not.toContain("sb_publishable_secret_token");
  });

  it("enforces bounded timeouts for hung HTTP and database probes", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
    process.env.DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const hangingFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });

    const hangingDbQuery = (_url: string, signal: AbortSignal) =>
      new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          const err = new Error("Query aborted");
          err.name = "AbortError";
          reject(err);
        });
      });

    const diagnostics = await getInternalDiagnostics({
      fetchImpl: hangingFetch,
      databaseQueryImpl: hangingDbQuery,
      timeoutMs: 30,
    });

    expect(diagnostics.readiness.status).toBe("unhealthy");
    expect(diagnostics.readiness.checks).toEqual({
      configuration: "ok",
      supabase_auth: "unreachable",
      database: "unreachable",
    });
    const dbSub = diagnostics.subsystems.find((s) => s.id === "database");
    expect(dbSub?.category).toBe("timeout");
  });

  it("labels invalid TCP reachability checks accurately without claiming SQL query success", async () => {
    const result = await probePostgresEndpointReachability("not-a-url", 20);
    expect(result.reachable).toBe(false);
    expect(result.label).not.toContain("SELECT 1");
    expect(result.category).toBe("invalid_config");
  });
});

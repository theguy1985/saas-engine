import "server-only";

import net from "node:net";
import postgres from "postgres";
import { EnvValidationError, getPublicEnv, type PublicEnv } from "../env";
import { getServerEnv, type ServerEnv } from "../env.server";

export type ReadinessCheckState = "ok" | "not_configured" | "unreachable" | "error";
export type OverallReadinessState = "ready" | "degraded" | "unhealthy";

export type DiagnosticCategory =
  | "ok"
  | "not_configured"
  | "timeout"
  | "connection_refused"
  | "auth_failed"
  | "http_error"
  | "invalid_config"
  | "unknown_error";

export interface LivenessStatus {
  status: "ok";
  service: "saas-engine-console";
}

export interface ReadinessReport {
  status: OverallReadinessState;
  checks: {
    configuration: "ok" | "error";
    supabase_auth: ReadinessCheckState;
    database: ReadinessCheckState;
  };
}

export interface DiagnosticSubsystem {
  id: "console" | "configuration" | "supabase_auth" | "database";
  name: string;
  state: ReadinessCheckState;
  category: DiagnosticCategory;
  detail: string;
  latencyMs: number | null;
}

export interface InternalDiagnosticsReport {
  checkedAt: string;
  readiness: ReadinessReport;
  environment: {
    nodeEnv: "development" | "test" | "production" | "invalid";
    appName: string;
    appUrl: string;
    supabaseConfigured: boolean;
    databaseConfigured: boolean;
    strictMode: boolean;
  };
  subsystems: DiagnosticSubsystem[];
}

export interface HealthProbeOptions {
  fetchImpl?: typeof fetch;
  databaseQueryImpl?: (databaseUrl: string, signal: AbortSignal) => Promise<void>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const DEFAULT_PROBE_TIMEOUT_MS = 2500;

function classifyErrorCategory(error: unknown): DiagnosticCategory {
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    if (
      error.name === "AbortError" ||
      error.name === "TimeoutError" ||
      message.includes("timeout")
    ) {
      return "timeout";
    }
    if (message.includes("econnrefused") || message.includes("enotfound")) {
      return "connection_refused";
    }
    if (
      message.includes("password authentication") ||
      message.includes("28p01") ||
      message.includes("28000") ||
      message.includes("auth")
    ) {
      return "auth_failed";
    }
  }
  return "unknown_error";
}

function logSanitizedProbeFailure(
  subsystem: string,
  category: DiagnosticCategory,
  latencyMs: number | null,
): void {
  // Never log connection strings, tokens, keys, or raw exception messages that may include secrets.
  console.warn("[health] Dependency probe failed", {
    subsystem,
    category,
    latencyMs,
  });
}

async function runWithTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();

  if (externalSignal?.aborted) {
    controller.abort(externalSignal.reason);
    throw new Error("Health probe aborted");
  }

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const timeoutError = new Error(`Timed out after ${timeoutMs}ms`);
      timeoutError.name = "TimeoutError";
      controller.abort(timeoutError);
      reject(timeoutError);
    }, timeoutMs);
  });

  try {
    return await Promise.race([work(controller.signal), timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

async function defaultDatabaseQuery(databaseUrl: string, signal: AbortSignal): Promise<void> {
  const sql = postgres(databaseUrl, {
    max: 1,
    idle_timeout: 1,
    connect_timeout: 2,
    prepare: false,
  });

  const onAbort = () => {
    void sql.end({ timeout: 0 }).catch(() => {});
  };
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    if (signal.aborted) {
      throw new Error("Database query aborted");
    }
    await sql`SELECT 1`;
  } finally {
    signal.removeEventListener("abort", onAbort);
    await sql.end({ timeout: 1 }).catch(() => {});
  }
}

async function checkSupabaseAuthHealth(
  url: string,
  apiKey: string,
  options: HealthProbeOptions,
): Promise<DiagnosticSubsystem> {
  const startedAt = performance.now();
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const healthUrl = new URL("/auth/v1/health", url).toString();

  try {
    const response = await runWithTimeout(
      (signal) =>
        fetchImpl(healthUrl, {
          method: "GET",
          headers: {
            apikey: apiKey,
          },
          cache: "no-store",
          signal,
        }),
      timeoutMs,
      options.signal,
    );

    const latencyMs = Math.round(performance.now() - startedAt);
    if (response.ok) {
      return {
        id: "supabase_auth",
        name: "Supabase Auth API",
        state: "ok",
        category: "ok",
        detail: `Auth health check returned HTTP ${response.status}.`,
        latencyMs,
      };
    }

    logSanitizedProbeFailure("supabase_auth", "http_error", latencyMs);
    return {
      id: "supabase_auth",
      name: "Supabase Auth API",
      state: "error",
      category: "http_error",
      detail: `Auth health check returned HTTP ${response.status}.`,
      latencyMs,
    };
  } catch (error) {
    const latencyMs = Math.round(performance.now() - startedAt);
    const category = classifyErrorCategory(error);
    logSanitizedProbeFailure("supabase_auth", category, latencyMs);

    return {
      id: "supabase_auth",
      name: "Supabase Auth API",
      state: "unreachable",
      category,
      detail:
        category === "timeout"
          ? `Supabase Auth API timed out after ${timeoutMs}ms.`
          : "Supabase Auth API is unreachable.",
      latencyMs,
    };
  }
}

async function checkDatabaseReadiness(
  databaseUrl: string,
  options: HealthProbeOptions,
): Promise<DiagnosticSubsystem> {
  const startedAt = performance.now();
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const queryImpl = options.databaseQueryImpl ?? defaultDatabaseQuery;

  try {
    await runWithTimeout((signal) => queryImpl(databaseUrl, signal), timeoutMs, options.signal);
    const latencyMs = Math.round(performance.now() - startedAt);

    return {
      id: "database",
      name: "PostgreSQL Database",
      state: "ok",
      category: "ok",
      detail: "Authenticated PostgreSQL SELECT 1 query succeeded.",
      latencyMs,
    };
  } catch (error) {
    const latencyMs = Math.round(performance.now() - startedAt);
    const category = classifyErrorCategory(error);
    logSanitizedProbeFailure("database", category, latencyMs);

    const state: ReadinessCheckState = category === "auth_failed" ? "error" : "unreachable";
    const detail =
      category === "timeout"
        ? `PostgreSQL SELECT 1 query timed out after ${timeoutMs}ms.`
        : category === "auth_failed"
          ? "PostgreSQL authentication failed."
          : "PostgreSQL database is unreachable.";

    return {
      id: "database",
      name: "PostgreSQL Database",
      state,
      category,
      detail,
      latencyMs,
    };
  }
}

/**
 * Performs a raw TCP endpoint reachability check without executing SQL or authentication.
 * Explicitly labeled "PostgreSQL endpoint reachable" so it is never confused with SELECT 1 readiness.
 */
export async function probePostgresEndpointReachability(
  databaseUrl: string,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
): Promise<{ reachable: boolean; label: string; category: DiagnosticCategory; latencyMs: number }> {
  const startedAt = performance.now();

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(databaseUrl);
  } catch {
    return {
      reachable: false,
      label: "PostgreSQL endpoint configuration invalid",
      category: "invalid_config",
      latencyMs: 0,
    };
  }

  const host = parsedUrl.hostname;
  const port = parsedUrl.port ? Number.parseInt(parsedUrl.port, 10) : 5432;

  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;

    const finish = (reachable: boolean, label: string, category: DiagnosticCategory) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.destroy();
      resolve({
        reachable,
        label,
        category,
        latencyMs: Math.round(performance.now() - startedAt),
      });
    };

    const timer = setTimeout(() => {
      finish(false, "PostgreSQL endpoint unreachable (timeout)", "timeout");
    }, timeoutMs);

    socket.once("connect", () => {
      finish(true, "PostgreSQL endpoint reachable", "ok");
    });

    socket.once("error", () => {
      finish(false, "PostgreSQL endpoint unreachable", "connection_refused");
    });
  });
}

/**
 * Minimal process liveness check for GET /api/health.
 */
export function getLivenessStatus(): LivenessStatus {
  return {
    status: "ok",
    service: "saas-engine-console",
  };
}

export function computeReadinessStatus(checks: ReadinessReport["checks"]): OverallReadinessState {
  if (
    checks.configuration === "error" ||
    checks.supabase_auth === "unreachable" ||
    checks.supabase_auth === "error" ||
    checks.database === "unreachable" ||
    checks.database === "error"
  ) {
    return "unhealthy";
  }

  if (checks.supabase_auth === "not_configured" || checks.database === "not_configured") {
    return "degraded";
  }

  return "ready";
}

/**
 * Returns internal server-side diagnostics including latency and sanitized error categories.
 * Must NEVER be exposed directly from public unauthenticated API endpoints.
 */
export async function getInternalDiagnostics(
  options: HealthProbeOptions = {},
): Promise<InternalDiagnosticsReport> {
  const checkedAt = new Date().toISOString();

  let publicEnv: PublicEnv;
  let serverEnv: ServerEnv;

  try {
    serverEnv = getServerEnv();
    publicEnv = getPublicEnv({ strict: serverEnv.strictMode });
  } catch (error) {
    const isValidationError = error instanceof EnvValidationError;
    logSanitizedProbeFailure("configuration", "invalid_config", 0);

    const checks: ReadinessReport["checks"] = {
      configuration: "error",
      supabase_auth: "not_configured",
      database: "not_configured",
    };

    return {
      checkedAt,
      readiness: {
        status: computeReadinessStatus(checks),
        checks,
      },
      environment: {
        nodeEnv: "invalid",
        appName: "SaaS Engine",
        appUrl: "http://localhost:3000",
        supabaseConfigured: false,
        databaseConfigured: false,
        strictMode: false,
      },
      subsystems: [
        {
          id: "console",
          name: "Console Runtime",
          state: "ok",
          category: "ok",
          detail: "Next.js App Router runtime active.",
          latencyMs: 0,
        },
        {
          id: "configuration",
          name: "Environment Validation",
          state: "error",
          category: "invalid_config",
          detail: isValidationError
            ? "Environment validation failed (check server logs for field paths)."
            : "Configuration could not be loaded.",
          latencyMs: 0,
        },
        {
          id: "supabase_auth",
          name: "Supabase Auth API",
          state: "not_configured",
          category: "not_configured",
          detail: "Skipped due to invalid configuration.",
          latencyMs: null,
        },
        {
          id: "database",
          name: "PostgreSQL Database",
          state: "not_configured",
          category: "not_configured",
          detail: "Skipped due to invalid configuration.",
          latencyMs: null,
        },
      ],
    };
  }

  const supabaseTargetUrl = serverEnv.supabaseServerUrl ?? publicEnv.supabase.url;

  const supabaseCheckPromise: Promise<DiagnosticSubsystem> =
    supabaseTargetUrl && publicEnv.supabase.publishableKey
      ? checkSupabaseAuthHealth(supabaseTargetUrl, publicEnv.supabase.publishableKey, options)
      : Promise.resolve({
          id: "supabase_auth",
          name: "Supabase Auth API",
          state: "not_configured",
          category: "not_configured",
          detail: "Not configured. Set NEXT_PUBLIC_SUPABASE_URL and publishable key to verify.",
          latencyMs: null,
        });

  const databaseCheckPromise: Promise<DiagnosticSubsystem> = serverEnv.databaseUrl
    ? checkDatabaseReadiness(serverEnv.databaseUrl, options)
    : Promise.resolve({
        id: "database",
        name: "PostgreSQL Database",
        state: "not_configured",
        category: "not_configured",
        detail: "Not configured. Set server DATABASE_URL to verify SELECT 1 readiness.",
        latencyMs: null,
      });

  const [supabaseCheck, databaseCheck] = await Promise.all([
    supabaseCheckPromise,
    databaseCheckPromise,
  ]);

  const checks: ReadinessReport["checks"] = {
    configuration: "ok",
    supabase_auth: supabaseCheck.state,
    database: databaseCheck.state,
  };

  return {
    checkedAt,
    readiness: {
      status: computeReadinessStatus(checks),
      checks,
    },
    environment: {
      nodeEnv: publicEnv.nodeEnv,
      appName: publicEnv.appName,
      appUrl: publicEnv.appUrl,
      supabaseConfigured: publicEnv.supabase.configured,
      databaseConfigured: serverEnv.databaseUrl !== null,
      strictMode: serverEnv.strictMode,
    },
    subsystems: [
      {
        id: "console",
        name: "Console Runtime",
        state: "ok",
        category: "ok",
        detail: "Next.js App Router runtime active.",
        latencyMs: 0,
      },
      {
        id: "configuration",
        name: "Environment Validation",
        state: "ok",
        category: "ok",
        detail: "Public and server Zod schemas validated successfully.",
        latencyMs: 0,
      },
      supabaseCheck,
      databaseCheck,
    ],
  };
}

/**
 * Returns sanitized readiness status suitable for GET /api/health/ready.
 */
export async function getReadinessReport(
  options: HealthProbeOptions = {},
): Promise<ReadinessReport> {
  const diagnostics = await getInternalDiagnostics(options);
  return diagnostics.readiness;
}

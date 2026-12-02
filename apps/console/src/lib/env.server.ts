import "server-only";

import { z } from "zod";
import { EnvValidationError, formatSanitizedZodIssues, isHttpUrl } from "./env";

function emptyToUndefined(value: unknown): unknown {
  if (typeof value === "string" && value.trim() === "") {
    return undefined;
  }
  return value;
}

const POSTGRES_PROTOCOLS = new Set(["postgres:", "postgresql:"]);

export function isPostgresUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return POSTGRES_PROTOCOLS.has(parsed.protocol) && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

const optionalHttpUrl = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .refine(isHttpUrl, { message: "Must be a valid http:// or https:// URL." })
    .optional(),
);

const optionalPostgresUrl = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .refine(isPostgresUrl, {
      message: "Must be a valid PostgreSQL connection string (postgres:// or postgresql://).",
    })
    .optional(),
);

const optionalTrimmedString = z.preprocess(emptyToUndefined, z.string().trim().min(1).optional());

const optionalStrictFlag = z.preprocess(
  emptyToUndefined,
  z.enum(["true", "false"]).default("false"),
);

const rawServerEnvSchema = z.object({
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(["development", "test", "production"]).default("development"),
  ),
  SUPABASE_SERVER_URL: optionalHttpUrl,
  DATABASE_URL: optionalPostgresUrl,
  SUPABASE_SERVICE_ROLE_KEY: optionalTrimmedString,
  STRICT_ENV_VALIDATION: optionalStrictFlag,
});

export interface ParseServerEnvOptions {
  requireDatabase?: boolean;
  requireServiceRole?: boolean;
  strict?: boolean;
}

export interface ServerEnv {
  supabaseServerUrl: string | null;
  databaseUrl: string | null;
  hasServiceRoleKey: boolean;
  strictMode: boolean;
}

/**
 * Validates server-only environment variables.
 * Never exposes secret values in validation errors or returned objects.
 */
export function parseServerEnv(
  rawEnv: Record<string, string | undefined>,
  options: ParseServerEnvOptions = {},
): ServerEnv {
  if (typeof window !== "undefined") {
    throw new Error("Server environment variables cannot be accessed in browser code.");
  }

  const result = rawServerEnvSchema.safeParse(rawEnv);
  if (!result.success) {
    throw new EnvValidationError("server", formatSanitizedZodIssues(result.error));
  }

  const parsed = result.data;
  const strictMode = options.strict === true || parsed.STRICT_ENV_VALIDATION === "true";
  const isStrictProduction = parsed.NODE_ENV === "production" && strictMode;

  const issues: Array<{ path: string; message: string }> = [];

  if ((options.requireDatabase === true || isStrictProduction) && !parsed.DATABASE_URL) {
    issues.push({
      path: "DATABASE_URL",
      message: "Required PostgreSQL connection string is missing.",
    });
  }

  if (options.requireServiceRole === true && !parsed.SUPABASE_SERVICE_ROLE_KEY) {
    issues.push({
      path: "SUPABASE_SERVICE_ROLE_KEY",
      message: "Required server service-role key is missing.",
    });
  }

  if (issues.length > 0) {
    throw new EnvValidationError("server", issues);
  }

  return {
    supabaseServerUrl: parsed.SUPABASE_SERVER_URL ?? null,
    databaseUrl: parsed.DATABASE_URL ?? null,
    hasServiceRoleKey: parsed.SUPABASE_SERVICE_ROLE_KEY !== undefined,
    strictMode,
  };
}

/**
 * Returns validated server-only environment configuration from process.env.
 * Never exposes raw service-role secret values.
 */
export function getServerEnv(options: ParseServerEnvOptions = {}): ServerEnv {
  return parseServerEnv(
    {
      NODE_ENV: process.env.NODE_ENV,
      SUPABASE_SERVER_URL: process.env.SUPABASE_SERVER_URL,
      DATABASE_URL: process.env.DATABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
      STRICT_ENV_VALIDATION: process.env.STRICT_ENV_VALIDATION,
    },
    options,
  );
}

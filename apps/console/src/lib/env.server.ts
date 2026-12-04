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

const optionalFixtureFlag = z.preprocess(emptyToUndefined, z.enum(["0", "1"]).optional());

const rawServerEnvSchema = z.object({
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(["development", "test", "production"]).default("development"),
  ),
  SUPABASE_SERVER_URL: optionalHttpUrl,
  DATABASE_URL: optionalPostgresUrl,
  SUPABASE_SERVICE_ROLE_KEY: optionalTrimmedString,
  STRICT_ENV_VALIDATION: optionalStrictFlag,
  ENABLE_COMMERCIAL_TEST_FIXTURE: optionalFixtureFlag,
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
  commercialTestFixtureRequested: boolean;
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

  if (parsed.NODE_ENV === "production" && parsed.ENABLE_COMMERCIAL_TEST_FIXTURE === "1") {
    issues.push({
      path: "ENABLE_COMMERCIAL_TEST_FIXTURE",
      message: "Development test fixtures cannot be enabled when NODE_ENV is production.",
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
    commercialTestFixtureRequested: parsed.ENABLE_COMMERCIAL_TEST_FIXTURE === "1",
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
      ENABLE_COMMERCIAL_TEST_FIXTURE: process.env.ENABLE_COMMERCIAL_TEST_FIXTURE,
    },
    options,
  );
}

const optionalPortNumber = z.preprocess(
  emptyToUndefined,
  z.coerce
    .number()
    .int("SMTP_PORT must be an integer.")
    .min(1, "SMTP_PORT must be between 1 and 65535.")
    .max(65535, "SMTP_PORT must be between 1 and 65535.")
    .optional(),
);

const optionalBooleanFlag = z.preprocess(emptyToUndefined, z.enum(["true", "false"]).optional());

const rawEmailServerEnvSchema = z.object({
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(["development", "test", "production"]).default("development"),
  ),
  MAILPIT_URL: optionalHttpUrl,
  EMAIL_FROM: optionalTrimmedString,
  SMTP_HOST: optionalTrimmedString,
  SMTP_PORT: optionalPortNumber,
  SMTP_SECURE: optionalBooleanFlag,
  SMTP_USER: optionalTrimmedString,
  SMTP_PASS: optionalTrimmedString,
});

export interface SmtpRuntimeConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string | null;
  pass: string | null;
}

export interface EmailServerEnv {
  nodeEnv: "development" | "test" | "production";
  mailpitUrl: string | null;
  emailFrom: string;
  smtp: SmtpRuntimeConfig | null;
}

/**
 * Validates server-only email delivery configuration (Mailpit or production SMTP).
 * Never runs in browser bundles and never exposes credentials in validation errors.
 */
export function parseEmailServerEnv(rawEnv: Record<string, string | undefined>): EmailServerEnv {
  if (typeof window !== "undefined") {
    throw new Error("Server environment variables cannot be accessed in browser code.");
  }

  const result = rawEmailServerEnvSchema.safeParse(rawEnv);
  if (!result.success) {
    throw new EnvValidationError("server", formatSanitizedZodIssues(result.error));
  }

  const parsed = result.data;
  const issues: Array<{ path: string; message: string }> = [];

  if (parsed.SMTP_HOST && !parsed.EMAIL_FROM) {
    issues.push({
      path: "EMAIL_FROM",
      message: "EMAIL_FROM is required when SMTP_HOST is configured.",
    });
  }

  if ((parsed.SMTP_USER && !parsed.SMTP_PASS) || (!parsed.SMTP_USER && parsed.SMTP_PASS)) {
    issues.push({
      path: "SMTP_USER",
      message: "SMTP_USER and SMTP_PASS must both be set together when authenticating.",
    });
  }

  if (issues.length > 0) {
    throw new EnvValidationError("server", issues);
  }

  const smtpPort = parsed.SMTP_PORT ?? 587;
  const smtpSecure = parsed.SMTP_SECURE ? parsed.SMTP_SECURE === "true" : smtpPort === 465;

  return {
    nodeEnv: parsed.NODE_ENV,
    mailpitUrl: parsed.MAILPIT_URL ?? null,
    emailFrom: parsed.EMAIL_FROM ?? "SaaS Engine <noreply@saas-engine.local>",
    smtp: parsed.SMTP_HOST
      ? {
          host: parsed.SMTP_HOST,
          port: smtpPort,
          secure: smtpSecure,
          user: parsed.SMTP_USER ?? null,
          pass: parsed.SMTP_PASS ?? null,
        }
      : null,
  };
}

/**
 * Returns validated server-only email configuration from process.env.
 */
export function getEmailServerEnv(): EmailServerEnv {
  return parseEmailServerEnv({
    NODE_ENV: process.env.NODE_ENV,
    MAILPIT_URL: process.env.MAILPIT_URL,
    EMAIL_FROM: process.env.EMAIL_FROM,
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_SECURE: process.env.SMTP_SECURE,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
  });
}

export interface PlatformAdminEnv {
  emailAllowlist: readonly string[];
  hasAllowlist: boolean;
}

const allowlistEmailSchema = z.string().email();

/**
 * Validates and normalizes `PLATFORM_ADMIN_EMAIL_ALLOWLIST` without ever exposing
 * raw allowlist entries in error messages, logs, or browser bundles.
 */
export function parsePlatformAdminEnv(
  rawEnv: Record<string, string | undefined>,
): PlatformAdminEnv {
  if (typeof window !== "undefined") {
    throw new Error("Server environment variables cannot be accessed in browser code.");
  }

  const rawValue = rawEnv.PLATFORM_ADMIN_EMAIL_ALLOWLIST;
  if (typeof rawValue !== "string" || rawValue.trim().length === 0) {
    return {
      emailAllowlist: [],
      hasAllowlist: false,
    };
  }

  const candidates = rawValue
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);

  for (const candidate of candidates) {
    if (!allowlistEmailSchema.safeParse(candidate).success) {
      throw new EnvValidationError("server", [
        {
          path: "PLATFORM_ADMIN_EMAIL_ALLOWLIST",
          message: "Contains one or more invalid email addresses.",
        },
      ]);
    }
  }

  const normalized = Array.from(new Set(candidates));
  return {
    emailAllowlist: normalized,
    hasAllowlist: normalized.length > 0,
  };
}

/**
 * Returns normalized server-only platform administrator allowlist settings.
 */
export function getPlatformAdminEnv(): PlatformAdminEnv {
  return parsePlatformAdminEnv({
    PLATFORM_ADMIN_EMAIL_ALLOWLIST: process.env.PLATFORM_ADMIN_EMAIL_ALLOWLIST,
  });
}

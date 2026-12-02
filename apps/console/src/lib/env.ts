import { z } from "zod";

function emptyToUndefined(value: unknown): unknown {
  if (typeof value === "string" && value.trim() === "") {
    return undefined;
  }
  return value;
}

const HTTP_PROTOCOLS = new Set(["http:", "https:"]);

export function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return HTTP_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

const httpUrlString = z
  .string()
  .trim()
  .refine(isHttpUrl, { message: "Must be a valid http:// or https:// URL." });

const optionalTrimmedString = z.preprocess(emptyToUndefined, z.string().trim().min(1).optional());
const optionalHttpUrl = z.preprocess(emptyToUndefined, httpUrlString.optional());

export interface ParsePublicEnvOptions {
  /**
   * When true, missing Supabase URL or publishable key throws an EnvValidationError.
   * Defaults to false in Milestone 01 so the console can render an honest "Not configured" state.
   */
  requireSupabase?: boolean;
  /**
   * When true in production, requires explicit NEXT_PUBLIC_APP_URL and Supabase configuration.
   */
  strict?: boolean;
}

export class EnvValidationError extends Error {
  public readonly issues: ReadonlyArray<{ path: string; message: string }>;

  constructor(
    scope: "public" | "server",
    issues: ReadonlyArray<{ path: string; message: string }>,
  ) {
    const details = issues.map((issue) => `  - ${issue.path}: ${issue.message}`).join("\n");
    super(`Invalid ${scope} environment configuration:\n${details}`);
    this.name = "EnvValidationError";
    this.issues = issues;
  }
}

const rawPublicEnvSchema = z.object({
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(["development", "test", "production"]).default("development"),
  ),
  NEXT_PUBLIC_APP_NAME: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default("SaaS Engine"),
  ),
  NEXT_PUBLIC_APP_URL: optionalHttpUrl,
  NEXT_PUBLIC_SUPABASE_URL: optionalHttpUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: optionalTrimmedString,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: optionalTrimmedString,
});

export interface PublicEnv {
  nodeEnv: "development" | "test" | "production";
  appName: string;
  appUrl: string;
  supabase: {
    configured: boolean;
    url: string | null;
    publishableKey: string | null;
  };
}

export function formatSanitizedZodIssues(
  error: z.ZodError,
): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join(".") : "(root)",
    // Never include received/raw values in formatted error output.
    message: issue.message,
  }));
}

/**
 * Validates public (browser-safe) environment variables from an input record.
 * Never reads or returns server-only secrets.
 */
export function parsePublicEnv(
  rawEnv: Record<string, string | undefined>,
  options: ParsePublicEnvOptions = {},
): PublicEnv {
  const result = rawPublicEnvSchema.safeParse(rawEnv);
  if (!result.success) {
    throw new EnvValidationError("public", formatSanitizedZodIssues(result.error));
  }

  const parsed = result.data;
  const isStrictProduction = parsed.NODE_ENV === "production" && options.strict === true;
  const requireSupabase = options.requireSupabase === true || isStrictProduction;

  const issues: Array<{ path: string; message: string }> = [];

  if (isStrictProduction && parsed.NEXT_PUBLIC_APP_URL === undefined) {
    issues.push({
      path: "NEXT_PUBLIC_APP_URL",
      message: "Required in strict production mode.",
    });
  }

  const supabaseUrl = parsed.NEXT_PUBLIC_SUPABASE_URL ?? null;
  const supabaseKey =
    parsed.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? parsed.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? null;

  if (supabaseUrl !== null && supabaseKey === null) {
    issues.push({
      path: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      message: "Required when NEXT_PUBLIC_SUPABASE_URL is configured.",
    });
  }

  if (supabaseKey !== null && supabaseUrl === null) {
    issues.push({
      path: "NEXT_PUBLIC_SUPABASE_URL",
      message: "Required when NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is configured.",
    });
  }

  if (requireSupabase && (supabaseUrl === null || supabaseKey === null)) {
    if (supabaseUrl === null && !issues.some((i) => i.path === "NEXT_PUBLIC_SUPABASE_URL")) {
      issues.push({
        path: "NEXT_PUBLIC_SUPABASE_URL",
        message: "Mandatory Supabase URL is missing.",
      });
    }
    if (
      supabaseKey === null &&
      !issues.some((i) => i.path === "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
    ) {
      issues.push({
        path: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
        message: "Mandatory Supabase publishable key is missing.",
      });
    }
  }

  if (issues.length > 0) {
    throw new EnvValidationError("public", issues);
  }

  return {
    nodeEnv: parsed.NODE_ENV,
    appName: parsed.NEXT_PUBLIC_APP_NAME,
    appUrl: parsed.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
    supabase: {
      configured: supabaseUrl !== null && supabaseKey !== null,
      url: supabaseUrl,
      publishableKey: supabaseKey,
    },
  };
}

/**
 * Returns validated public environment configuration from Next.js runtime/build env.
 */
export function getPublicEnv(options: ParsePublicEnvOptions = {}): PublicEnv {
  return parsePublicEnv(
    {
      NODE_ENV: process.env.NODE_ENV,
      NEXT_PUBLIC_APP_NAME: process.env.NEXT_PUBLIC_APP_NAME,
      NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    },
    options,
  );
}

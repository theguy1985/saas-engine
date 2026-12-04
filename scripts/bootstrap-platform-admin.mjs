import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const requireFromConsole = createRequire(
  path.resolve(import.meta.dirname, "../apps/console/package.json"),
);
const postgres = requireFromConsole("postgres");

const envLocalPath = path.resolve(import.meta.dirname, "../apps/console/.env.local");
if (fs.existsSync(envLocalPath)) {
  process.loadEnvFile(envLocalPath);
}

function readTargetEmailArg() {
  const emailFlagIndex = process.argv.indexOf("--email");
  if (emailFlagIndex === -1 || !process.argv[emailFlagIndex + 1]) {
    throw new Error("Usage: pnpm platform:bootstrap-admin -- --email <verified-operator-email>");
  }
  return process.argv[emailFlagIndex + 1].trim().toLowerCase();
}

function parseAllowlist(rawValue) {
  if (!rawValue || rawValue.trim().length === 0) {
    return new Set();
  }
  return new Set(
    rawValue
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0),
  );
}

async function main() {
  const targetEmail = readTargetEmailArg();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required to run administrator bootstrap.");
  }

  const allowlist = parseAllowlist(process.env.PLATFORM_ADMIN_EMAIL_ALLOWLIST);
  if (allowlist.size === 0 || !allowlist.has(targetEmail)) {
    throw new Error(
      "Bootstrap rejected: target email is not permitted by PLATFORM_ADMIN_EMAIL_ALLOWLIST.",
    );
  }

  const sql = postgres(databaseUrl, { max: 1 });
  try {
    const [authUser] = await sql`
      SELECT id::text AS id, email_confirmed_at
      FROM auth.users
      WHERE lower(email) = ${targetEmail}
    `;

    if (!authUser || !authUser.email_confirmed_at) {
      throw new Error(
        "Bootstrap rejected: user must sign up and confirm their email address before bootstrapping.",
      );
    }

    const [result] = await sql`
      SELECT outcome, role::text AS role, status::text AS status
      FROM private.bootstrap_platform_administrator(${authUser.id}::uuid)
    `;

    console.log(
      JSON.stringify({
        outcome: result?.outcome,
        role: result?.role,
        status: result?.status,
      }),
    );
  } finally {
    await sql.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

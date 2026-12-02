import Link from "next/link";
import { ArrowRight, Database, Layers, Server, ShieldCheck } from "lucide-react";
import { StatusBadge } from "@/components/status-badge";
import { getInternalDiagnostics, type DiagnosticSubsystem } from "@/lib/supabase/health";

export const dynamic = "force-dynamic";

function redactForProduction(subsystem: DiagnosticSubsystem): DiagnosticSubsystem {
  return {
    id: subsystem.id,
    name: subsystem.name,
    state: subsystem.state,
    category: subsystem.category,
    detail:
      subsystem.state === "ok"
        ? "Verified."
        : subsystem.state === "not_configured"
          ? "Not configured."
          : "Unavailable.",
    latencyMs: null,
  };
}

export default async function HomePage() {
  const report = await getInternalDiagnostics();
  const isLocalDev =
    report.environment.nodeEnv === "development" || report.environment.nodeEnv === "test";

  const visibleSubsystems = isLocalDev
    ? report.subsystems
    : report.subsystems.map(redactForProduction);

  const okCount = visibleSubsystems.filter((item) => item.state === "ok").length;
  const unconfiguredCount = visibleSubsystems.filter(
    (item) => item.state === "not_configured",
  ).length;

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <header className="space-y-2 border-b border-[var(--border)] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              Modular SaaS Platform Foundation
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
              {report.environment.appName}
            </h1>
          </div>
          <Link
            href="/status"
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-sm font-medium hover:bg-[var(--muted)]"
          >
            <span>Platform Status</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
        <p className="max-w-2xl text-sm text-[var(--muted-foreground)]">
          Engineering foundation for building independent, multi-tenant SaaS products on shared
          infrastructure, strict TypeScript boundaries, and Supabase PostgreSQL.
        </p>
      </header>

      {/* Platform Status Section */}
      <section aria-labelledby="platform-status-heading" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="platform-status-heading" className="text-lg font-semibold tracking-tight">
            Platform Status
          </h2>
          <p className="text-xs text-[var(--muted-foreground)]">
            Readiness: <span className="font-mono">{report.readiness.status}</span> &middot;{" "}
            {okCount} ok &middot; {unconfiguredCount} not configured
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {visibleSubsystems.map((subsystem) => (
            <article
              key={subsystem.id}
              className="flex flex-col justify-between rounded-lg border border-[var(--border)] bg-[var(--card)] p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-sm font-semibold">{subsystem.name}</h3>
                <StatusBadge state={subsystem.state} />
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[var(--muted-foreground)]">
                {subsystem.detail}
              </p>
              {isLocalDev && subsystem.latencyMs !== null && (
                <p className="mt-3 text-xs font-mono text-[var(--muted-foreground)]">
                  Latency: {subsystem.latencyMs}ms
                </p>
              )}
            </article>
          ))}
        </div>
      </section>

      {/* Development Environment & Architecture Info */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section
          aria-labelledby="dev-env-heading"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-5"
        >
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-[var(--muted-foreground)]" aria-hidden="true" />
            <h2 id="dev-env-heading" className="text-base font-semibold">
              Development Environment
            </h2>
          </div>

          <dl className="mt-4 divide-y divide-[var(--border)] text-sm">
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-[var(--muted-foreground)]">Runtime Mode</dt>
              <dd className="font-mono text-xs">{report.environment.nodeEnv}</dd>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-[var(--muted-foreground)]">Console URL</dt>
              <dd className="font-mono text-xs">{report.environment.appUrl}</dd>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-[var(--muted-foreground)]">Supabase Public Config</dt>
              <dd className="font-mono text-xs">
                {report.environment.supabaseConfigured ? "Configured" : "Not configured"}
              </dd>
            </div>
            {isLocalDev && (
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[var(--muted-foreground)]">Server Database URL</dt>
                <dd className="font-mono text-xs">
                  {report.environment.databaseConfigured ? "Configured" : "Not configured"}
                </dd>
              </div>
            )}
          </dl>
        </section>

        <section
          aria-labelledby="architecture-scope-heading"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-5"
        >
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-[var(--muted-foreground)]" aria-hidden="true" />
            <h2 id="architecture-scope-heading" className="text-base font-semibold">
              Foundation Scope (Milestone 01)
            </h2>
          </div>

          <ul className="mt-4 space-y-3 text-sm text-[var(--muted-foreground)]">
            <li className="flex items-start gap-2.5">
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
              <span>
                Nx + pnpm workspace with strict TypeScript, ESLint module boundaries, Zod
                environment validation, Vitest, and Playwright.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Database
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--muted-foreground)]"
                aria-hidden="true"
              />
              <span>
                Supabase local CLI workflow ready. Tenant schemas, authentication flows, RBAC, and
                billing modules are intentionally deferred to subsequent milestones.
              </span>
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
}

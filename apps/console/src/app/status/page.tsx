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

export default async function StatusPage() {
  const report = await getInternalDiagnostics();
  const isLocalDev =
    report.environment.nodeEnv === "development" || report.environment.nodeEnv === "test";
  const visibleSubsystems = isLocalDev
    ? report.subsystems
    : report.subsystems.map(redactForProduction);

  const supabaseNeedsSetup =
    isLocalDev && report.subsystems.some((s) => s.id === "supabase_auth" && s.state !== "ok");

  return (
    <div className="space-y-8">
      <header className="space-y-2 border-b border-[var(--border)] pb-6">
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
          Infrastructure Readiness
        </p>
        <h1 className="text-2xl font-bold tracking-tight">Platform Status</h1>
        <p className="text-sm text-[var(--muted-foreground)]">
          Overall readiness: <span className="font-mono">{report.readiness.status}</span>.{" "}
          {isLocalDev ? (
            <>
              Local diagnostics checked at{" "}
              <time dateTime={report.checkedAt}>{report.checkedAt}</time>.
            </>
          ) : (
            "Detailed latency and host diagnostics are restricted to local development and server logs."
          )}
        </p>
      </header>

      <section aria-labelledby="subsystem-checks-heading" className="space-y-4">
        <h2 id="subsystem-checks-heading" className="text-lg font-semibold">
          Infrastructure Checks
        </h2>

        <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--card)]">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="border-b border-[var(--border)] bg-[var(--muted)] text-xs uppercase tracking-wider text-[var(--muted-foreground)]">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Subsystem
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Status
                </th>
                {isLocalDev && (
                  <th scope="col" className="px-4 py-3 font-medium">
                    Latency
                  </th>
                )}
                <th scope="col" className="px-4 py-3 font-medium">
                  Detail
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {visibleSubsystems.map((subsystem) => (
                <tr key={subsystem.id}>
                  <td className="px-4 py-3 font-medium">{subsystem.name}</td>
                  <td className="px-4 py-3">
                    <StatusBadge state={subsystem.state} />
                  </td>
                  {isLocalDev && (
                    <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">
                      {subsystem.latencyMs !== null ? `${subsystem.latencyMs}ms` : "—"}
                    </td>
                  )}
                  <td className="px-4 py-3 text-xs text-[var(--muted-foreground)]">
                    {subsystem.detail}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {supabaseNeedsSetup && (
        <section
          aria-labelledby="supabase-setup-heading"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-5"
        >
          <h2 id="supabase-setup-heading" className="text-base font-semibold">
            Connecting Local Supabase
          </h2>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            Supabase is currently not connected. Start the local stack with Docker running and copy
            the generated URL and publishable key into{" "}
            <code className="rounded bg-[var(--muted)] px-1.5 py-0.5 font-mono text-xs">
              apps/console/.env.local
            </code>
            .
          </p>
          <pre className="mt-3 overflow-x-auto rounded-md bg-[var(--muted)] p-3 font-mono text-xs">
            {`pnpm supabase:start\ncp .env.example apps/console/.env.local`}
          </pre>
        </section>
      )}

      <section aria-labelledby="health-api-heading" className="space-y-2">
        <h2 id="health-api-heading" className="text-base font-semibold">
          Health Endpoints
        </h2>
        <ul className="space-y-1 text-sm text-[var(--muted-foreground)]">
          <li>
            Liveness:{" "}
            <a
              href="/api/health"
              className="font-mono text-xs underline underline-offset-4 hover:text-[var(--foreground)]"
            >
              GET /api/health
            </a>
          </li>
          <li>
            Readiness:{" "}
            <a
              href="/api/health/ready"
              className="font-mono text-xs underline underline-offset-4 hover:text-[var(--foreground)]"
            >
              GET /api/health/ready
            </a>
          </li>
        </ul>
      </section>
    </div>
  );
}

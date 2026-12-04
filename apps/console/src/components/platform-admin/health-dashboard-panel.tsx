import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { OperationalHealthState, OperationalHealthSummary } from "@/lib/platform/operations";
import { cn } from "@/lib/utils";

const STATE_BADGE_MAP: Record<OperationalHealthState, { label: string; badgeClass: string }> = {
  healthy: {
    label: "Healthy",
    badgeClass:
      "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-200",
  },
  degraded: {
    label: "Degraded",
    badgeClass:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-200",
  },
  unavailable: {
    label: "Unavailable",
    badgeClass:
      "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200",
  },
  not_checked: {
    label: "Not checked",
    badgeClass: "border-[var(--border)] bg-[var(--muted)] text-[var(--muted-foreground)]",
  },
};

interface HealthDashboardPanelProps {
  health: OperationalHealthSummary;
}

export function HealthDashboardPanel({ health }: HealthDashboardPanelProps) {
  const overallBadge = STATE_BADGE_MAP[health.overallState];

  return (
    <section
      aria-labelledby="operational-health-heading"
      data-testid="platform-health-dashboard"
      className="space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="operational-health-heading" className="text-base font-semibold">
            Platform Operational Health
          </h2>
          <p className="text-xs text-[var(--muted-foreground)]">
            Checked at{" "}
            <time dateTime={health.checkedAt}>
              {new Date(health.checkedAt).toISOString().slice(0, 19).replace("T", " ")}Z
            </time>
            . Liveness is evaluated independently of dependency readiness.
          </p>
        </div>

        <span
          data-testid="platform-health-overall"
          className={cn(
            "inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium",
            overallBadge.badgeClass,
          )}
        >
          Overall: {overallBadge.label}
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {health.indicators.map((indicator) => {
          const badge = STATE_BADGE_MAP[indicator.state];
          return (
            <article
              key={indicator.id}
              data-testid={`health-indicator-${indicator.id}`}
              className="flex flex-col justify-between rounded-lg border border-[var(--border)] bg-[var(--card)] p-4"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                    {indicator.label}
                  </h3>
                  <span
                    data-testid={`health-state-${indicator.id}`}
                    className={cn(
                      "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                      badge.badgeClass,
                    )}
                  >
                    {badge.label}
                  </span>
                </div>
                <p className="text-sm font-medium text-[var(--foreground)]">{indicator.summary}</p>
                <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
                  {indicator.detail}
                </p>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-[var(--border)] pt-2 text-[11px] text-[var(--muted-foreground)]">
                <span>
                  {indicator.latencyMs !== null && indicator.latencyMs !== undefined
                    ? `Probe: ${indicator.latencyMs}ms`
                    : "In-process / DB check"}
                </span>
                {indicator.id === "catalog" || indicator.id === "registry" ? (
                  <Link
                    href="/platform-admin/diagnostics"
                    className="inline-flex items-center gap-0.5 font-medium text-[var(--foreground)] hover:underline"
                  >
                    <span>Diagnostics</span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                ) : indicator.id === "recent_errors" ? (
                  <Link
                    href="/platform-admin/audit"
                    className="inline-flex items-center gap-0.5 font-medium text-[var(--foreground)] hover:underline"
                  >
                    <span>Audit</span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

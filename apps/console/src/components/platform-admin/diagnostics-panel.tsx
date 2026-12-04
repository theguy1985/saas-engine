import Link from "next/link";
import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import type {
  ProductDiagnosticIssue,
  ProductDiagnosticRow,
  ProductDiagnosticsReport,
} from "@/lib/platform/operations";
import { cn } from "@/lib/utils";

interface DiagnosticsPanelProps {
  checked: boolean;
  report: ProductDiagnosticsReport;
}

const ROW_STATUS_BADGES: Record<
  ProductDiagnosticRow["diagnosticStatus"],
  { label: string; className: string }
> = {
  healthy: {
    label: "Healthy",
    className:
      "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-200",
  },
  warning: {
    label: "Attention",
    className:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-200",
  },
  error: {
    label: "Inconsistent",
    className:
      "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200",
  },
};

function IssueSeverityIcon({ severity }: { severity: ProductDiagnosticIssue["severity"] }) {
  if (severity === "error") {
    return <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />;
  }
  return <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />;
}

export function DiagnosticsPanel({ checked, report }: DiagnosticsPanelProps) {
  return (
    <div className="space-y-8" data-testid="platform-diagnostics-panel">
      {!checked && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-200"
        >
          Unable to query catalog or tenant access aggregates from PostgreSQL. Static deployment
          module inspection is still displayed below.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-4">
          <p className="text-xs text-[var(--muted-foreground)]">Installed Modules</p>
          <p className="mt-1 text-2xl font-bold">{report.summary.installedCount}</p>
        </div>
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-4">
          <p className="text-xs text-[var(--muted-foreground)]">Published Catalog Products</p>
          <p className="mt-1 text-2xl font-bold">{report.summary.publishedCount}</p>
        </div>
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-4">
          <p className="text-xs text-[var(--muted-foreground)]">Diagnostic Errors</p>
          <p className="mt-1 text-2xl font-bold">{report.summary.errorCount}</p>
        </div>
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-4">
          <p className="text-xs text-[var(--muted-foreground)]">Operational Notices</p>
          <p className="mt-1 text-2xl font-bold">{report.summary.warningCount}</p>
        </div>
      </div>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Module, Catalog & Access Matrix</h2>
          <Link
            href="/platform-admin/catalog"
            className="text-xs font-medium text-[var(--foreground)] hover:underline"
          >
            Open Catalog Management
          </Link>
        </div>

        <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--card)]">
          <table className="w-full text-left text-sm">
            <thead className="bg-[var(--muted)]/50 text-xs text-[var(--muted-foreground)]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Module / Product</th>
                <th className="px-4 py-2.5 font-medium">Distribution</th>
                <th className="px-4 py-2.5 font-medium">Installed</th>
                <th className="px-4 py-2.5 font-medium">Registry</th>
                <th className="px-4 py-2.5 font-medium">Catalog</th>
                <th className="px-4 py-2.5 font-medium">Org Access (E/S/R)</th>
                <th className="px-4 py-2.5 font-medium">Diagnostic Status</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((row) => {
                const badge = ROW_STATUS_BADGES[row.diagnosticStatus];
                return (
                  <tr
                    key={row.moduleId}
                    data-testid={`diagnostic-row-${row.moduleId}`}
                    className="border-t border-[var(--border)]"
                  >
                    <td className="px-4 py-3">
                      <p className="font-medium">{row.productName}</p>
                      <p className="font-mono text-xs text-[var(--muted-foreground)]">
                        {row.moduleId}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs capitalize">{row.distribution}</td>
                    <td className="px-4 py-3 text-xs">{row.installed ? "Installed" : "Missing"}</td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {row.moduleStatus ?? "unavailable"}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs capitalize">{row.catalogStatus}</td>
                    <td
                      data-testid={`diagnostic-access-counts-${row.moduleId}`}
                      className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]"
                    >
                      {row.distribution === "internal"
                        ? "N/A (internal)"
                        : `${row.enabledOrgCount} / ${row.suspendedOrgCount} / ${row.revokedOrgCount}`}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        data-testid={`diagnostic-status-${row.moduleId}`}
                        className={cn(
                          "inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium",
                          badge.className,
                        )}
                      >
                        {badge.label}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3" data-testid="diagnostic-recovery-guidance">
        <h2 className="text-base font-semibold">Diagnostic Findings & Recovery Guidance</h2>
        {report.issues.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              All installed modules, catalog states, and organization access records are consistent.
            </span>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {report.issues.map((issue) => (
              <article
                key={`${issue.moduleId}:${issue.code}:${issue.productId ?? "none"}`}
                data-testid={`diagnostic-issue-${issue.code}`}
                className="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--card)] p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <IssueSeverityIcon severity={issue.severity} />
                    <div>
                      <h3 className="text-sm font-semibold">{issue.title}</h3>
                      <p className="font-mono text-xs text-[var(--muted-foreground)]">
                        module: {issue.moduleId}
                      </p>
                    </div>
                  </div>
                  <span className="rounded border border-[var(--border)] px-2 py-0.5 font-mono text-[11px] text-[var(--muted-foreground)]">
                    {issue.resolutionPath === "admin_ui" ? "Admin UI" : "Deploy / Migration"}
                  </span>
                </div>

                <dl className="space-y-1.5 text-xs">
                  <div>
                    <dt className="font-semibold text-[var(--foreground)]">What is wrong</dt>
                    <dd className="text-[var(--muted-foreground)]">{issue.whatIsWrong}</dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-[var(--foreground)]">Why it matters</dt>
                    <dd className="text-[var(--muted-foreground)]">{issue.whyItMatters}</dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-[var(--foreground)]">Recommended action</dt>
                    <dd className="text-[var(--muted-foreground)]">{issue.recommendedAction}</dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

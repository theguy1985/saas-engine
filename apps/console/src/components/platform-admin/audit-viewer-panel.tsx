import Link from "next/link";
import { FormAlert } from "@/components/auth/form-alert";
import type { AuditFilterInput } from "@/lib/platform/operations";
import type { PlatformAuditQueryResult } from "@/lib/platform/operations.server";

interface AuditViewerPanelProps {
  filters: AuditFilterInput;
  filterValidationError: string | null;
  result: PlatformAuditQueryResult;
}

function buildAuditHref(filters: AuditFilterInput, overrides: Partial<AuditFilterInput>): string {
  const merged = { ...filters, ...overrides };
  const params = new URLSearchParams();
  if (merged.page > 1) params.set("page", String(merged.page));
  if (merged.pageSize !== 25) params.set("pageSize", String(merged.pageSize));
  if (merged.actorUserId) params.set("actor", merged.actorUserId);
  if (merged.action) params.set("action", merged.action);
  if (merged.targetType) params.set("targetType", merged.targetType);
  if (merged.targetId) params.set("targetId", merged.targetId);
  if (merged.dateFrom) params.set("from", merged.dateFrom);
  if (merged.dateTo) params.set("to", merged.dateTo);
  if (merged.search) params.set("q", merged.search);
  if (merged.eventId) params.set("event", merged.eventId);

  const query = params.toString();
  return query ? `/platform-admin/audit?${query}` : "/platform-admin/audit";
}

function formatUtcTimestamp(iso: string): string {
  return `${new Date(iso).toISOString().slice(0, 19).replace("T", " ")}Z`;
}

export function AuditViewerPanel({
  filters,
  filterValidationError,
  result,
}: AuditViewerPanelProps) {
  return (
    <div className="space-y-6">
      {filterValidationError && <FormAlert variant="error" message={filterValidationError} />}
      {result.queryError && <FormAlert variant="error" message={result.queryError} />}

      <form
        method="get"
        action="/platform-admin/audit"
        data-testid="audit-filter-form"
        className="grid gap-3 rounded-lg border border-[var(--border)] bg-[var(--card)] p-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-1">
          <label htmlFor="audit-filter-actor" className="block text-xs font-medium">
            Actor
          </label>
          <select
            id="audit-filter-actor"
            name="actor"
            defaultValue={filters.actorUserId}
            className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs"
          >
            <option value="">All actors</option>
            <option value="system">System (no actor)</option>
            {result.actors.map((actor) => (
              <option key={actor.userId} value={actor.userId}>
                {actor.displayName ? `${actor.displayName} (${actor.email})` : actor.email}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="audit-filter-action" className="block text-xs font-medium">
            Action
          </label>
          <select
            id="audit-filter-action"
            name="action"
            defaultValue={filters.action}
            className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs"
          >
            <option value="">All actions</option>
            {result.availableActions.map((action) => (
              <option key={action} value={action}>
                {action}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="audit-filter-target-type" className="block text-xs font-medium">
            Target Type
          </label>
          <select
            id="audit-filter-target-type"
            name="targetType"
            defaultValue={filters.targetType}
            className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs"
          >
            <option value="">All target types</option>
            {result.availableTargetTypes.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="audit-filter-target-id" className="block text-xs font-medium">
            Target ID
          </label>
          <input
            id="audit-filter-target-id"
            name="targetId"
            type="text"
            defaultValue={filters.targetId}
            placeholder="UUID, module slug, etc."
            className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="audit-filter-from" className="block text-xs font-medium">
            From Date (UTC)
          </label>
          <input
            id="audit-filter-from"
            name="from"
            type="date"
            defaultValue={filters.dateFrom}
            className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="audit-filter-to" className="block text-xs font-medium">
            To Date (UTC)
          </label>
          <input
            id="audit-filter-to"
            name="to"
            type="date"
            defaultValue={filters.dateTo}
            className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="audit-filter-search" className="block text-xs font-medium">
            Search
          </label>
          <input
            id="audit-filter-search"
            name="q"
            type="search"
            defaultValue={filters.search}
            placeholder="Action or target..."
            className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="audit-filter-page-size" className="block text-xs font-medium">
            Page Size
          </label>
          <select
            id="audit-filter-page-size"
            name="pageSize"
            defaultValue={String(filters.pageSize)}
            className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs"
          >
            <option value="10">10 per page</option>
            <option value="25">25 per page</option>
            <option value="50">50 per page</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1 sm:col-span-2 lg:col-span-4">
          <button
            type="submit"
            className="rounded-md bg-[var(--primary)] px-3.5 py-1.5 text-xs font-medium text-[var(--primary-foreground)] hover:opacity-90"
          >
            Apply filters
          </button>
          <Link
            href="/platform-admin/audit"
            className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--muted)]"
          >
            Reset
          </Link>
          <span
            className="ml-auto text-xs text-[var(--muted-foreground)]"
            data-testid="audit-total-count"
          >
            {result.totalCount} matching event(s)
          </span>
        </div>
      </form>

      {result.selectedEvent && (
        <section
          aria-labelledby="audit-detail-heading"
          data-testid="audit-event-detail"
          className="space-y-3 rounded-lg border border-indigo-200 bg-[var(--card)] p-5 dark:border-indigo-900/60"
        >
          <div className="flex items-start justify-between gap-2 border-b border-[var(--border)] pb-3">
            <div>
              <h2 id="audit-detail-heading" className="text-sm font-semibold">
                Audit Event Detail: <span className="font-mono">{result.selectedEvent.action}</span>
              </h2>
              <p className="font-mono text-xs text-[var(--muted-foreground)]">
                Event ID: {result.selectedEvent.id} ·{" "}
                {formatUtcTimestamp(result.selectedEvent.createdAt)}
              </p>
            </div>
            <Link
              href={buildAuditHref(filters, { eventId: "" })}
              className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs hover:bg-[var(--muted)]"
            >
              Close
            </Link>
          </div>

          <dl className="grid gap-3 text-xs sm:grid-cols-3">
            <div>
              <dt className="font-semibold text-[var(--muted-foreground)]">Actor</dt>
              <dd className="mt-0.5 font-mono">
                {result.selectedEvent.actorEmail
                  ? `${result.selectedEvent.actorDisplayName ? `${result.selectedEvent.actorDisplayName} · ` : ""}${result.selectedEvent.actorEmail}`
                  : (result.selectedEvent.actorUserId ?? "system")}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-[var(--muted-foreground)]">Target Type</dt>
              <dd className="mt-0.5 font-mono">{result.selectedEvent.targetType}</dd>
            </div>
            <div>
              <dt className="font-semibold text-[var(--muted-foreground)]">Target Identifier</dt>
              <dd className="mt-0.5 font-mono break-all">{result.selectedEvent.targetId}</dd>
            </div>
          </dl>

          <div>
            <p className="text-xs font-semibold text-[var(--muted-foreground)]">
              Sanitized Metadata
            </p>
            <pre className="mt-1 overflow-x-auto rounded-md bg-[var(--muted)] p-3 font-mono text-xs">
              {JSON.stringify(result.selectedEvent.metadata, null, 2)}
            </pre>
          </div>
        </section>
      )}

      {result.events.length === 0 ? (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-sm text-[var(--muted-foreground)]">
          No audit events match the current filter criteria.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--card)]">
          <table className="w-full text-left text-sm">
            <thead className="bg-[var(--muted)]/50 text-xs text-[var(--muted-foreground)]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Timestamp (UTC)</th>
                <th className="px-4 py-2.5 font-medium">Action</th>
                <th className="px-4 py-2.5 font-medium">Target</th>
                <th className="px-4 py-2.5 font-medium">Actor</th>
                <th className="px-4 py-2.5 text-right font-medium">Inspect</th>
              </tr>
            </thead>
            <tbody>
              {result.events.map((event) => (
                <tr key={event.id} className="border-t border-[var(--border)]">
                  <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-[var(--muted-foreground)]">
                    {formatUtcTimestamp(event.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs font-medium">{event.action}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-[var(--muted-foreground)]">
                    {event.targetType}: {event.targetId}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-[var(--muted-foreground)]">
                    {event.actorEmail ? (
                      <span>
                        {event.actorDisplayName ? `${event.actorDisplayName} · ` : ""}
                        <span className="font-mono">{event.actorEmail}</span>
                      </span>
                    ) : (
                      <span className="font-mono">{event.actorUserId ?? "system"}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <Link
                      href={buildAuditHref(filters, { eventId: event.id })}
                      className="text-xs font-medium text-[var(--foreground)] hover:underline"
                    >
                      View details
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div
        data-testid="audit-pagination"
        className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted-foreground)]"
      >
        <span>
          Page {result.page} of {result.totalPages}
        </span>
        <div className="flex items-center gap-2">
          {result.page > 1 ? (
            <Link
              href={buildAuditHref(filters, { page: result.page - 1, eventId: "" })}
              className="rounded-md border border-[var(--border)] px-3 py-1.5 font-medium text-[var(--foreground)] hover:bg-[var(--muted)]"
            >
              Previous
            </Link>
          ) : (
            <span className="rounded-md border border-[var(--border)] px-3 py-1.5 opacity-40">
              Previous
            </span>
          )}

          {result.page < result.totalPages ? (
            <Link
              href={buildAuditHref(filters, { page: result.page + 1, eventId: "" })}
              className="rounded-md border border-[var(--border)] px-3 py-1.5 font-medium text-[var(--foreground)] hover:bg-[var(--muted)]"
            >
              Next
            </Link>
          ) : (
            <span className="rounded-md border border-[var(--border)] px-3 py-1.5 opacity-40">
              Next
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

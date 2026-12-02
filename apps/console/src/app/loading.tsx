export default function Loading() {
  return (
    <div role="status" aria-live="polite" className="space-y-6 py-4">
      <div className="space-y-2">
        <div className="h-4 w-40 animate-pulse rounded bg-[var(--muted)]" />
        <div className="h-8 w-64 animate-pulse rounded bg-[var(--muted)]" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="h-28 animate-pulse rounded-lg border border-[var(--border)] bg-[var(--card)]" />
        <div className="h-28 animate-pulse rounded-lg border border-[var(--border)] bg-[var(--card)]" />
        <div className="h-28 animate-pulse rounded-lg border border-[var(--border)] bg-[var(--card)]" />
        <div className="h-28 animate-pulse rounded-lg border border-[var(--border)] bg-[var(--card)]" />
      </div>
      <span className="sr-only">Loading platform console...</span>
    </div>
  );
}

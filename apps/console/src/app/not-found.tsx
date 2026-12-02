import Link from "next/link";

export default function NotFound() {
  return (
    <section className="mx-auto my-12 max-w-lg rounded-lg border border-[var(--border)] bg-[var(--card)] p-6">
      <p className="font-mono text-xs text-[var(--muted-foreground)]">404</p>
      <h1 className="mt-1 text-xl font-semibold">Page not found</h1>
      <p className="mt-2 text-sm text-[var(--muted-foreground)]">
        The requested console route does not exist in this foundation milestone.
      </p>
      <Link
        href="/"
        className="mt-4 inline-flex items-center rounded-md bg-[var(--primary)] px-3.5 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
      >
        Return to Overview
      </Link>
    </section>
  );
}

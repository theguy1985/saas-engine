"use client";

import { useEffect } from "react";

interface ErrorBoundaryProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function GlobalError({ error, reset }: ErrorBoundaryProps) {
  useEffect(() => {
    console.error("Console runtime error:", error.digest ?? error.message);
  }, [error]);

  return (
    <section
      role="alert"
      className="mx-auto my-12 max-w-lg rounded-lg border border-[var(--border)] bg-[var(--card)] p-6"
    >
      <h1 className="text-lg font-semibold">Something went wrong</h1>
      <p className="mt-2 text-sm text-[var(--muted-foreground)]">
        An unexpected error occurred while rendering the console. Check server logs for details.
      </p>
      {error.digest && (
        <p className="mt-2 font-mono text-xs text-[var(--muted-foreground)]">
          Digest: {error.digest}
        </p>
      )}
      <button
        type="button"
        onClick={reset}
        className="mt-4 inline-flex items-center rounded-md bg-[var(--primary)] px-3.5 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
      >
        Try again
      </button>
    </section>
  );
}

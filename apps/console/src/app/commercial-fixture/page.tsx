import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, Lock } from "lucide-react";
import { requireCommercialProductRoute } from "@/lib/platform/contracts.server";

export const dynamic = "force-dynamic";

export default async function CommercialFixturePage() {
  const guard = await requireCommercialProductRoute({
    moduleId: "commercial-fixture",
    returnTo: "/commercial-fixture",
  });

  if (guard.status === "not_installed") {
    notFound();
  }

  if (guard.status === "denied") {
    return (
      <div
        data-testid="commercial-access-denied"
        className="mx-auto max-w-lg space-y-4 rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-center"
      >
        <Lock className="mx-auto h-8 w-8 text-[var(--muted-foreground)]" aria-hidden="true" />
        <h1 className="text-xl font-bold tracking-tight">Product access unavailable</h1>
        <p className="text-sm text-[var(--muted-foreground)]">
          Your active organization does not currently have access to this commercial product.
        </p>
        <p
          className="font-mono text-xs text-[var(--muted-foreground)]"
          data-testid="commercial-denial-reason"
        >
          {guard.decision.reason}
        </p>
        <div>
          <Link
            href="/products"
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Product Catalog</span>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="commercial-fixture-granted"
      className="space-y-4 rounded-lg border border-[var(--border)] bg-[var(--card)] p-6"
    >
      <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
        <h1 className="text-xl font-bold tracking-tight text-[var(--foreground)]">
          Commercial Fixture Active
        </h1>
      </div>
      <p className="text-sm text-[var(--muted-foreground)]">
        Commercial product access verified for organization{" "}
        <code className="rounded bg-[var(--muted)] px-1.5 py-0.5 font-mono text-xs">
          {guard.decision.organizationId}
        </code>
        .
      </p>
    </div>
  );
}

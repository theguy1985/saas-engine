import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { CreateOrganizationForm } from "@/components/organizations/create-organization-form";
import { requireAuthenticatedUser } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

export default async function NewOrganizationPage() {
  await requireAuthenticatedUser("/organizations/new");

  return (
    <div className="space-y-8">
      <header className="space-y-2 border-b border-[var(--border)] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              Organizations
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">Create organization</h1>
          </div>
          <Link
            href="/organizations"
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-sm font-medium hover:bg-[var(--muted)]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Organizations</span>
          </Link>
        </div>
        <p className="max-w-2xl text-sm text-[var(--muted-foreground)]">
          Organizations are created atomically with your initial owner membership via PostgreSQL
          RPC.
        </p>
      </header>

      <section className="max-w-xl rounded-lg border border-[var(--border)] bg-[var(--card)] p-6">
        <CreateOrganizationForm />
      </section>
    </div>
  );
}

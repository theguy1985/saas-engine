import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Info } from "lucide-react";
import { RoleBadge } from "@/components/organizations/role-badge";
import { getOrganizationBySlug } from "@/lib/organizations/server";
import type { OrganizationProductAccessStatus } from "@/lib/platform/contracts";
import { SUBSCRIPTION_STATUS_LABELS, type SubscriptionStatus } from "@/lib/subscriptions/domain";
import { getOrganizationSubscriptions, getSubscriptionEvents } from "@/lib/subscriptions/server";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

interface OrganizationSubscriptionsPageProps {
  params: Promise<{ slug: string }>;
}

const SUBSCRIPTION_BADGE_CLASS: Record<SubscriptionStatus, string> = {
  pending:
    "border-slate-200 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200",
  trialing:
    "border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-900/70 dark:bg-indigo-950/60 dark:text-indigo-200",
  active:
    "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-200",
  past_due:
    "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-200",
  suspended:
    "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-200",
  canceled:
    "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200",
  expired:
    "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
};

const ACCESS_STATUS_LABELS: Record<OrganizationProductAccessStatus | "none", string> = {
  enabled: "Enabled",
  suspended: "Suspended",
  revoked: "Revoked",
  none: "Not Enabled",
};

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toISOString().slice(0, 10);
}

function formatUtcTimestamp(iso: string): string {
  return `${new Date(iso).toISOString().slice(0, 19).replace("T", " ")}Z`;
}

export default async function OrganizationSubscriptionsPage({
  params,
}: OrganizationSubscriptionsPageProps) {
  const { slug } = await params;
  const { organization } = await getOrganizationBySlug(
    slug,
    `/organizations/${slug}/subscriptions`,
  );

  if (!organization) {
    notFound();
  }

  const [subscriptions, events] = await Promise.all([
    getOrganizationSubscriptions({ organizationId: organization.id }),
    getSubscriptionEvents({ organizationId: organization.id, limit: 50 }),
  ]);

  const productNameBySubscriptionId = new Map(
    subscriptions.map((sub) => [sub.id, sub.productName]),
  );

  return (
    <div className="space-y-8" data-testid="organization-subscriptions-page">
      <header className="space-y-2 border-b border-[var(--border)] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                Commercial Subscriptions
              </p>
              <RoleBadge role={organization.role} />
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">
              {organization.name} — Subscriptions
            </h1>
            <p className="mt-0.5 font-mono text-xs text-[var(--muted-foreground)]">
              /{organization.slug}
            </p>
          </div>

          <Link
            href={`/organizations/${organization.slug}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-sm font-medium hover:bg-[var(--muted)]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Organization</span>
          </Link>
        </div>
      </header>

      <div
        data-testid="subscription-access-distinction-notice"
        className="flex items-start gap-3 rounded-lg border border-[var(--border)] bg-[var(--card)] p-4 text-xs leading-relaxed text-[var(--muted-foreground)]"
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--foreground)]" aria-hidden="true" />
        <p>
          Subscription records track an organization&apos;s commercial lifecycle separately from
          runtime product availability. Product access is governed exclusively by{" "}
          <span className="font-mono text-[var(--foreground)]">organization_product_access</span>{" "}
          and is never granted automatically solely because a subscription record exists.
        </p>
      </div>

      <section aria-labelledby="org-subscriptions-heading" className="space-y-4">
        <h2 id="org-subscriptions-heading" className="text-base font-semibold">
          Organization Product Subscriptions
        </h2>

        {subscriptions.length === 0 ? (
          <div
            data-testid="subscriptions-empty-state"
            className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-sm text-[var(--muted-foreground)]"
          >
            This organization has no commercial product subscriptions yet.
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {subscriptions.map((sub) => {
              const accessKey = sub.runtimeAccessStatus ?? "none";
              const accessDiffers =
                (sub.status === "active" && sub.runtimeAccessStatus !== "enabled") ||
                (sub.status !== "active" && sub.runtimeAccessStatus === "enabled");

              return (
                <article
                  key={sub.id}
                  data-testid={`subscription-card-${sub.moduleId ?? sub.productId}`}
                  className="space-y-4 rounded-lg border border-[var(--border)] bg-[var(--card)] p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold">{sub.productName}</h3>
                      <p className="font-mono text-xs text-[var(--muted-foreground)]">
                        {sub.moduleId ? `module: ${sub.moduleId}` : `product: ${sub.productId}`}
                      </p>
                    </div>
                    <span
                      data-testid={`subscription-status-${sub.moduleId ?? sub.productId}`}
                      className={cn(
                        "rounded-full border px-2.5 py-0.5 text-xs font-medium",
                        SUBSCRIPTION_BADGE_CLASS[sub.status],
                      )}
                    >
                      {SUBSCRIPTION_STATUS_LABELS[sub.status]}
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 gap-3 border-t border-[var(--border)] pt-3 text-xs">
                    <div>
                      <dt className="text-[var(--muted-foreground)]">Runtime Product Access</dt>
                      <dd
                        data-testid={`subscription-runtime-access-${sub.moduleId ?? sub.productId}`}
                        className="mt-0.5 font-medium text-[var(--foreground)]"
                      >
                        {ACCESS_STATUS_LABELS[accessKey]}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--muted-foreground)]">Started</dt>
                      <dd className="mt-0.5 font-mono">{formatDate(sub.startedAt)}</dd>
                    </div>
                    {(sub.trialStartsAt || sub.trialEndsAt) && (
                      <div className="col-span-2">
                        <dt className="text-[var(--muted-foreground)]">Trial Period</dt>
                        <dd className="mt-0.5 font-mono">
                          {formatDate(sub.trialStartsAt)} → {formatDate(sub.trialEndsAt)}
                        </dd>
                      </div>
                    )}
                    {(sub.currentPeriodStartsAt || sub.currentPeriodEndsAt) && (
                      <div className="col-span-2">
                        <dt className="text-[var(--muted-foreground)]">Current Period</dt>
                        <dd className="mt-0.5 font-mono">
                          {formatDate(sub.currentPeriodStartsAt)} →{" "}
                          {formatDate(sub.currentPeriodEndsAt)}
                        </dd>
                      </div>
                    )}
                    {(sub.cancelAtPeriodEnd ||
                      sub.cancelRequestedAt ||
                      sub.canceledAt ||
                      sub.endedAt) && (
                      <div className="col-span-2 space-y-0.5">
                        <dt className="text-[var(--muted-foreground)]">Cancellation / End</dt>
                        <dd className="font-mono">
                          {[
                            sub.cancelAtPeriodEnd ? "Cancels at period end" : null,
                            sub.cancelRequestedAt
                              ? `Requested ${formatDate(sub.cancelRequestedAt)}`
                              : null,
                            sub.canceledAt ? `Canceled ${formatDate(sub.canceledAt)}` : null,
                            sub.endedAt ? `Ended ${formatDate(sub.endedAt)}` : null,
                          ]
                            .filter((part): part is string => part !== null)
                            .join(" · ")}
                        </dd>
                      </div>
                    )}
                  </dl>

                  {accessDiffers && (
                    <p
                      data-testid={`subscription-access-divergence-${sub.moduleId ?? sub.productId}`}
                      className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-200"
                    >
                      Commercial subscription status ({SUBSCRIPTION_STATUS_LABELS[sub.status]})
                      differs from runtime product access ({ACCESS_STATUS_LABELS[accessKey]}).
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section aria-labelledby="subscription-history-heading" className="space-y-3">
        <h2 id="subscription-history-heading" className="text-base font-semibold">
          Subscription Lifecycle History
        </h2>

        {events.length === 0 ? (
          <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-5 text-sm text-[var(--muted-foreground)]">
            No subscription lifecycle events recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--card)]">
            <table className="w-full text-left text-sm" data-testid="subscription-events-table">
              <thead className="bg-[var(--muted)]/50 text-xs text-[var(--muted-foreground)]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Timestamp (UTC)</th>
                  <th className="px-4 py-2.5 font-medium">Product</th>
                  <th className="px-4 py-2.5 font-medium">Event</th>
                  <th className="px-4 py-2.5 font-medium">Transition</th>
                  <th className="px-4 py-2.5 font-medium">Actor</th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id} className="border-t border-[var(--border)]">
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-[var(--muted-foreground)]">
                      {formatUtcTimestamp(event.createdAt)}
                    </td>
                    <td className="px-4 py-2.5 text-xs font-medium">
                      {productNameBySubscriptionId.get(event.subscriptionId) ??
                        event.subscriptionId}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">{event.eventType}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-[var(--muted-foreground)]">
                      {event.previousStatus ?? "none"} → {event.newStatus ?? "unchanged"}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-[var(--muted-foreground)]">
                      {event.actorType}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

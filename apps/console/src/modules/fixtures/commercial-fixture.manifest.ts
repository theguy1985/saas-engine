import type { ProductModuleManifest } from "@/lib/platform/contracts";

/**
 * Controlled verification fixture manifest for commercial product access and
 * catalog E2E / integration testing. Enabled only when explicitly opted in via
 * `ENABLE_COMMERCIAL_TEST_FIXTURE=1`, while still enforcing full database
 * catalog publishing, organization access records, and PostgreSQL RLS.
 */
export const commercialFixtureModuleManifest: ProductModuleManifest = {
  id: "commercial-fixture",
  name: "Commercial Fixture",
  description:
    "Controlled commercial module fixture used to verify catalog publishing, organization access control, and route gating.",
  version: "1.0.0",
  distribution: "commercial",
  baseRoute: "/commercial-fixture",
  icon: "boxes",
  status: "active",
  requiredCapabilities: ["auth", "organizations", "active-organization", "rls-database"],
  navigation: [
    {
      id: "commercial-fixture.overview",
      label: "Commercial Fixture",
      href: "/commercial-fixture",
      icon: "boxes",
      description: "Organization-gated commercial fixture route",
    },
  ],
  metadata: {
    owner: "platform-verification",
    fixtureOnly: "true",
  },
};

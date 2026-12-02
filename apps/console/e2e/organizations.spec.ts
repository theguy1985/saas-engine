import crypto from "node:crypto";
import { expect, test } from "@playwright/test";

const MAILPIT_API_URL = "http://127.0.0.1:54324/api/v1";

interface MailpitListResponse {
  messages?: Array<{
    ID: string;
    To?: Array<{ Address?: string }>;
  }>;
}

interface MailpitMessageResponse {
  Text?: string;
  HTML?: string;
}

async function waitForInvitationAcceptPath(recipientEmail: string): Promise<string> {
  const deadline = Date.now() + 10_000;

  while (Date.now() < deadline) {
    const listRes = await fetch(`${MAILPIT_API_URL}/messages`);
    if (listRes.ok) {
      const listJson = (await listRes.json()) as MailpitListResponse;
      const match = listJson.messages?.find((msg) =>
        msg.To?.some((addr) => addr.Address?.toLowerCase() === recipientEmail.toLowerCase()),
      );

      if (match) {
        const msgRes = await fetch(`${MAILPIT_API_URL}/message/${match.ID}`);
        if (msgRes.ok) {
          const msgJson = (await msgRes.json()) as MailpitMessageResponse;
          const body = `${msgJson.Text ?? ""}\n${msgJson.HTML ?? ""}`;
          const matchUrl = body.match(
            /https?:\/\/[^\s"'<>]+\/invitations\/accept\?token=[^\s"'<>]+/,
          );
          if (matchUrl?.[0]) {
            const parsed = new URL(matchUrl[0].replace(/&amp;/g, "&"));
            return `${parsed.pathname}${parsed.search}`;
          }
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  throw new Error(`Timed out waiting for invitation email in Mailpit for ${recipientEmail}`);
}

test.describe("Organizations, Memberships & Invitations", () => {
  test("protects organization routes from unauthenticated visitors and hides unauthenticated invite details", async ({
    page,
  }) => {
    await page.goto("/organizations");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Forganizations$/);

    await page.goto("/organizations/new");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Forganizations%2Fnew$/);

    await page.goto("/organizations/acme/members");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Forganizations%2Facme%2Fmembers$/);

    await page.goto("/invitations/accept?token=sampletoken1234567890");
    await expect(
      page.getByRole("heading", { name: "Organization invitation", level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in to accept" })).toBeVisible();

    const unauthSlugCheck = await page.request.get(
      "/api/organizations/slug-availability?slug=acme",
    );
    expect([401, 503]).toContain(unauthSlugCheck.status());
  });

  test("completes organization creation, invitation delivery & acceptance, role management, and member removal", async ({
    browser,
    page,
  }) => {
    const readinessRes = await page.request.get("/api/health/ready");
    const readiness = (await readinessRes.json()) as {
      checks?: { supabase_auth?: string };
    };

    test.skip(
      readiness.checks?.supabase_auth !== "ok",
      "Local Supabase Auth is not running/configured for live organization E2E.",
    );

    const suffix = crypto.randomUUID().slice(0, 8);
    const ownerEmail = `e2e-owner-${suffix}@example.com`;
    const memberEmail = `e2e-member-${suffix}@example.com`;
    const password = "OrgE2ePassword123";
    const orgName = `Acme E2E ${suffix}`;
    const orgSlug = `acme-e2e-${suffix}`;

    // 1. Owner signs up and creates an organization.
    await page.goto("/auth/sign-up");
    await page.getByLabel("Display name").fill("Owner E2E");
    await page.getByLabel("Email address").fill(ownerEmail);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.getByRole("link", { name: "Organizations" }).first().click();
    await expect(page).toHaveURL(/\/organizations$/);
    await page.getByRole("link", { name: "Create organization" }).first().click();
    await expect(page).toHaveURL(/\/organizations\/new$/);

    await page.getByLabel("Organization name").fill(orgName);
    await expect(page.getByLabel("Organization slug")).toHaveValue(orgSlug);
    await expect(page.getByText("Slug is available")).toBeVisible();
    await page.getByRole("button", { name: "Create organization" }).click();

    // Redirects to organization details page.
    await expect(page).toHaveURL(new RegExp(`/organizations/${orgSlug}$`));
    await expect(page.getByRole("heading", { name: orgName, level: 1 })).toBeVisible();

    // Verify listing shows created organization.
    await page.getByRole("link", { name: "All Organizations" }).click();
    await expect(page).toHaveURL(/\/organizations$/);
    await expect(page.getByRole("heading", { name: orgName, level: 2 })).toBeVisible();
    await page.getByRole("link", { name: "Open" }).first().click();
    await expect(page).toHaveURL(new RegExp(`/organizations/${orgSlug}$`));

    // 2. Owner invites Member B.
    await page.getByRole("link", { name: /Members & Invitations/i }).click();
    await expect(page).toHaveURL(new RegExp(`/organizations/${orgSlug}/members$`));

    await page.getByLabel("Invitee email").fill(memberEmail);
    await page.getByLabel("Role", { exact: true }).selectOption("member");
    await page.getByRole("button", { name: "Send invitation" }).click();

    await expect(page.getByText(new RegExp(`Invitation sent to ${memberEmail}`))).toBeVisible();
    await expect(page.getByRole("cell", { name: memberEmail })).toBeVisible();

    const acceptPath = await waitForInvitationAcceptPath(memberEmail);

    // 3. Independent browser context for Member B accepts the invitation.
    const memberContext = await browser.newContext();
    const memberPage = await memberContext.newPage();

    try {
      await memberPage.goto(acceptPath);
      await memberPage.getByRole("link", { name: "Create account", exact: true }).click();
      await memberPage.getByLabel("Display name").fill("Member E2E");
      await memberPage.getByLabel("Email address").fill(memberEmail);
      await memberPage.getByLabel("Password", { exact: true }).fill(password);
      await memberPage.getByRole("button", { name: "Create account" }).click();

      await expect(memberPage).toHaveURL(/\/invitations\/accept\?token=/);
      await expect(memberPage.getByRole("heading", { name: `Join ${orgName}` })).toBeVisible();
      await memberPage.getByRole("button", { name: "Accept invitation" }).click();

      await expect(memberPage).toHaveURL(new RegExp(`/organizations/${orgSlug}\\?status=joined$`));
      await expect(memberPage.getByText("You have joined this organization.")).toBeVisible();

      // Member does NOT see Delete organization or Invite Member controls.
      await expect(memberPage.getByRole("button", { name: "Delete organization" })).toHaveCount(0);
      await memberPage.getByRole("link", { name: /Members & Invitations/i }).click();
      await expect(memberPage.getByRole("heading", { name: "Invite Member" })).toHaveCount(0);
      await expect(memberPage.getByRole("button", { name: "Promote to admin" })).toHaveCount(0);
    } finally {
      await memberContext.close();
    }

    // 4. Owner manages Member B's role and removes Member B.
    await page.reload();
    await expect(page.getByText("Member E2E")).toBeVisible();

    await page.getByRole("button", { name: "Promote to admin" }).click();
    await expect(page.getByText("Member role updated to admin.")).toBeVisible();

    await page.getByRole("button", { name: "Demote to member" }).click();
    await expect(page.getByText("Member role updated to member.")).toBeVisible();

    await page.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("button", { name: "Confirm remove" }).click();
    await expect(page.getByText("Member removed from the organization.")).toBeVisible();
    await expect(page.getByText("Member E2E")).toHaveCount(0);

    // 5. Verify removed member no longer has access to the organization.
    const removedMemberContext = await browser.newContext();
    const removedMemberPage = await removedMemberContext.newPage();
    try {
      await removedMemberPage.goto("/auth/sign-in");
      await removedMemberPage.getByLabel("Email address").fill(memberEmail);
      await removedMemberPage.getByLabel("Password", { exact: true }).fill(password);
      await removedMemberPage.getByRole("button", { name: "Sign in" }).click();
      await expect(removedMemberPage).toHaveURL(/\/dashboard$/);

      await removedMemberPage.goto(`/organizations/${orgSlug}`);
      await expect(
        removedMemberPage.getByRole("heading", { name: "Page not found", level: 1 }),
      ).toBeVisible();
      await expect(removedMemberPage.getByRole("heading", { name: orgName })).toHaveCount(0);
    } finally {
      await removedMemberContext.close();
    }
  });
});

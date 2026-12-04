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

test.describe("Milestone 03.1 — Projects & Organization-Scoped Resources", () => {
  test("protects project routes from unauthenticated visitors", async ({ page }) => {
    await page.goto("/projects");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fprojects$/);

    await page.goto("/projects/new");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fprojects%2Fnew$/);

    await page.goto("/projects/core-api");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fprojects%2Fcore-api$/);
  });

  test("handles empty states, project CRUD, archive/restore permissions, switching organizations, and cross-tenant isolation", async ({
    browser,
    page,
  }) => {
    const readinessRes = await page.request.get("/api/health/ready");
    const readiness = (await readinessRes.json()) as {
      checks?: { supabase_auth?: string };
    };

    test.skip(
      readiness.checks?.supabase_auth !== "ok",
      "Local Supabase Auth is not running/configured for live project E2E.",
    );

    const suffix = crypto.randomUUID().slice(0, 8);
    const ownerEmail = `proj-owner-${suffix}@example.com`;
    const memberEmail = `proj-member-${suffix}@example.com`;
    const outsiderEmail = `proj-outsider-${suffix}@example.com`;
    const password = "ProjectE2ePassword123";

    const orgOneName = `Alpha ProjOrg ${suffix}`;
    const orgOneSlug = `alpha-projorg-${suffix}`;
    const orgTwoName = `Beta ProjOrg ${suffix}`;
    const orgTwoSlug = `beta-projorg-${suffix}`;

    // 1. Sign up Owner -> /projects shows no-organization state cleanly.
    await page.goto("/auth/sign-up");
    await page.getByLabel("Display name").fill("Project Owner");
    await page.getByLabel("Email address").fill(ownerEmail);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await expect(page.getByTestId("nav-group-platform")).toBeVisible();
    await expect(page.getByTestId("nav-group-products")).toBeVisible();
    await expect(
      page.getByTestId("nav-group-products").getByRole("link", { name: "Projects" }),
    ).toBeVisible();

    await page.getByTestId("nav-group-products").getByRole("link", { name: "Projects" }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.getByTestId("projects-no-organization")).toBeVisible();

    // 2. Create Org One -> /projects shows empty state with Create CTA.
    await page
      .getByTestId("projects-no-organization")
      .getByRole("link", { name: "Create organization" })
      .click();
    await page.getByLabel("Organization name").fill(orgOneName);
    await page.getByRole("button", { name: "Create organization" }).click();
    await expect(page).toHaveURL(new RegExp(`/organizations/${orgOneSlug}$`));

    await page.getByRole("link", { name: "Projects" }).first().click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.getByTestId("projects-empty-state")).toBeVisible();

    // 3. Create a project in Org One with custom description.
    await page.getByRole("link", { name: "Create project" }).first().click();
    await expect(page).toHaveURL(/\/projects\/new$/);

    await page.getByLabel("Project name").fill("Alpha Portal");
    await expect(page.getByLabel("Project slug")).toHaveValue("alpha-portal");
    await page.getByLabel("Description").fill("Initial organization project");
    await page.getByRole("button", { name: "Create project" }).click();

    await expect(page).toHaveURL(/\/projects\/alpha-portal\?status=created$/);
    await expect(page.getByText(`Project created in ${orgOneName}.`)).toBeVisible();
    await expect(page.getByTestId("project-detail-status")).toHaveText("Active");

    // Update project metadata on detail page.
    await page.getByLabel("Project name").fill("Alpha Portal Updated");
    await page.getByLabel("Description").fill("Updated summary from E2E");
    await page.getByRole("button", { name: "Save project" }).click();
    await expect(page.getByText("Project details updated.")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Alpha Portal Updated", level: 1 }),
    ).toBeVisible();

    // Archive and restore as owner, verifying /projects status filters.
    await page.getByRole("button", { name: "Archive project" }).click();
    await expect(page.getByText("Project archived.")).toBeVisible();
    await expect(page.getByTestId("project-detail-status")).toHaveText("Archived");

    await page.getByRole("link", { name: "All Projects" }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.getByTestId("project-card-alpha-portal")).toBeVisible();

    await page
      .getByRole("navigation", { name: "Project status filter" })
      .getByRole("link", { name: "Active" })
      .click();
    await expect(page.getByTestId("projects-empty-state")).toBeVisible();

    await page
      .getByRole("navigation", { name: "Project status filter" })
      .getByRole("link", { name: "Archived" })
      .click();
    await expect(page.getByTestId("project-card-alpha-portal")).toBeVisible();

    await page.getByTestId("project-card-alpha-portal").getByRole("link", { name: "Open" }).click();
    await page.getByRole("button", { name: "Restore project" }).click();
    await expect(page.getByText("Project restored to active status.")).toBeVisible();
    await expect(page.getByTestId("project-detail-status")).toHaveText("Active");

    // 4. Create Org Two -> switches active organization automatically -> Org One's project is not visible.
    await page.goto("/organizations/new");
    await page.getByLabel("Organization name").fill(orgTwoName);
    await page.getByRole("button", { name: "Create organization" }).click();
    await expect(page).toHaveURL(new RegExp(`/organizations/${orgTwoSlug}$`));

    await page.goto("/projects");
    await expect(page.getByTestId("projects-empty-state")).toBeVisible();
    await expect(page.getByTestId("project-card-alpha-portal")).toHaveCount(0);

    // Direct URL to Org One's project while Org Two is active shows not found.
    await page.goto("/projects/alpha-portal");
    await expect(page.getByRole("heading", { name: "Project not found", level: 1 })).toBeVisible();

    // Creating a project with an identical slug in Org Two succeeds.
    await page.goto("/projects/new");
    await page.getByLabel("Project name").fill("Beta Portal");
    await page.getByLabel("Project slug").fill("alpha-portal");
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page).toHaveURL(/\/projects\/alpha-portal\?status=created$/);
    await expect(page.getByText(`Project created in ${orgTwoName}.`)).toBeVisible();

    // Switch back to Org One on /projects -> list refreshes to show Alpha Portal Updated.
    await page.goto("/projects");
    const select = page.getByTestId("organization-switcher").getByLabel("Active organization");
    const orgOneOptionValue = await select
      .locator("option", { hasText: orgOneName })
      .getAttribute("value");
    await select.selectOption(orgOneOptionValue!);
    await expect(page.getByTestId("active-organization-slug")).toHaveText(`/${orgOneSlug}`);
    await expect(
      page.getByRole("heading", { name: "Alpha Portal Updated", level: 2 }),
    ).toBeVisible();

    // 5. Invite Member to Org One and verify Member cannot archive/restore while Owner can.
    await page.goto(`/organizations/${orgOneSlug}/members`);
    await page.getByLabel("Invitee email").fill(memberEmail);
    await page.getByLabel("Role", { exact: true }).selectOption("member");
    await page.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByText(new RegExp(`Invitation sent to ${memberEmail}`))).toBeVisible();

    const acceptPath = await waitForInvitationAcceptPath(memberEmail);
    const memberContext = await browser.newContext();
    const memberPage = await memberContext.newPage();
    try {
      await memberPage.goto(acceptPath);
      await memberPage.getByRole("link", { name: "Create account", exact: true }).click();
      await memberPage.getByLabel("Display name").fill("Project Member");
      await memberPage.getByLabel("Email address").fill(memberEmail);
      await memberPage.getByLabel("Password", { exact: true }).fill(password);
      await memberPage.getByRole("button", { name: "Create account" }).click();
      await expect(memberPage).toHaveURL(/\/invitations\/accept\?token=/);
      await memberPage.getByRole("button", { name: "Accept invitation" }).click();
      await expect(memberPage).toHaveURL(
        new RegExp(`/organizations/${orgOneSlug}\\?status=joined$`),
      );

      await memberPage.goto("/projects/alpha-portal");
      await expect(memberPage.getByRole("button", { name: "Archive project" })).toHaveCount(0);
      await expect(memberPage.getByRole("button", { name: "Restore project" })).toHaveCount(0);
      await expect(memberPage.getByTestId("project-lifecycle-restricted-note")).toBeVisible();

      await memberPage.getByLabel("Description").fill("Edited by regular member");
      await memberPage.getByRole("button", { name: "Save project" }).click();
      await expect(memberPage.getByText("Project details updated.")).toBeVisible();
    } finally {
      await memberContext.close();
    }

    // 6. Outsider in an unrelated organization cannot access /projects/alpha-portal directly.
    const outsiderContext = await browser.newContext();
    const outsiderPage = await outsiderContext.newPage();
    try {
      await outsiderPage.goto("/auth/sign-up");
      await outsiderPage.getByLabel("Display name").fill("Outsider User");
      await outsiderPage.getByLabel("Email address").fill(outsiderEmail);
      await outsiderPage.getByLabel("Password", { exact: true }).fill(password);
      await outsiderPage.getByRole("button", { name: "Create account" }).click();
      await expect(outsiderPage).toHaveURL(/\/dashboard$/);

      await outsiderPage.goto("/organizations/new");
      await outsiderPage.getByLabel("Organization name").fill(`Outsider Org ${suffix}`);
      await outsiderPage.getByRole("button", { name: "Create organization" }).click();
      await expect(outsiderPage).toHaveURL(new RegExp(`/organizations/outsider-org-${suffix}$`));

      await outsiderPage.goto("/projects/alpha-portal");
      await expect(
        outsiderPage.getByRole("heading", { name: "Project not found", level: 1 }),
      ).toBeVisible();
    } finally {
      await outsiderContext.close();
    }
  });
});

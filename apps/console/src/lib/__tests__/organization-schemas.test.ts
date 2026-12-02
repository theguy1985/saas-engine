import { describe, expect, it } from "vitest";
import { parseEmailServerEnv } from "../env.server";
import {
  createOrganizationSchema,
  deleteOrganizationSchema,
  generateOrganizationSlug,
  invitationTokenSchema,
  inviteMemberSchema,
  inviteRoleSchema,
  organizationSlugSchema,
} from "../organizations/schemas";

describe("Organization & invitation Zod schemas", () => {
  it("generates clean slugs from organization names", () => {
    expect(generateOrganizationSlug("Acme Corp!")).toBe("acme-corp");
    expect(generateOrganizationSlug("  Hello   World  123 ")).toBe("hello-world-123");
    expect(generateOrganizationSlug("---My___Org---")).toBe("my-org");
  });

  it("validates organization slugs and rejects invalid formats", () => {
    expect(organizationSlugSchema.safeParse("acme-corp-1").success).toBe(true);
    expect(organizationSlugSchema.safeParse("ab").success).toBe(true);

    for (const invalid of [
      "a",
      "Acme",
      "-leading",
      "trailing-",
      "double--hyphen",
      "under_score",
      "has space",
      "a".repeat(64),
    ]) {
      expect(organizationSlugSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("validates createOrganizationSchema and deleteOrganizationSchema confirmation", () => {
    expect(createOrganizationSchema.safeParse({ name: "  Acme  ", slug: "acme" }).success).toBe(
      true,
    );
    expect(createOrganizationSchema.safeParse({ name: "   ", slug: "acme" }).success).toBe(false);

    expect(
      deleteOrganizationSchema.safeParse({
        organizationId: "11111111-1111-4111-8111-111111111111",
        expectedSlug: "acme",
        confirmSlug: "acme",
      }).success,
    ).toBe(true);

    const mismatch = deleteOrganizationSchema.safeParse({
      organizationId: "11111111-1111-4111-8111-111111111111",
      expectedSlug: "acme",
      confirmSlug: "wrong-slug",
    });
    expect(mismatch.success).toBe(false);
  });

  it("validates invitation emails, non-owner invite roles, and token format", () => {
    expect(inviteRoleSchema.safeParse("admin").success).toBe(true);
    expect(inviteRoleSchema.safeParse("member").success).toBe(true);
    expect(inviteRoleSchema.safeParse("owner").success).toBe(false);

    const parsedInvite = inviteMemberSchema.safeParse({
      organizationId: "11111111-1111-4111-8111-111111111111",
      email: "  New.Member@Example.COM ",
      role: "member",
    });
    expect(parsedInvite.success).toBe(true);
    if (parsedInvite.success) {
      expect(parsedInvite.data.email).toBe("new.member@example.com");
    }

    expect(invitationTokenSchema.safeParse("short").success).toBe(false);
    expect(invitationTokenSchema.safeParse("a".repeat(32)).success).toBe(true);
  });

  it("validates server-only email/SMTP configuration safely", () => {
    const devDefaults = parseEmailServerEnv({});
    expect(devDefaults.mailpitUrl).toBeNull();
    expect(devDefaults.smtp).toBeNull();

    expect(() =>
      parseEmailServerEnv({
        SMTP_HOST: "smtp.example.com",
        EMAIL_FROM: "",
      }),
    ).toThrowError(/EMAIL_FROM/);

    expect(() =>
      parseEmailServerEnv({
        SMTP_HOST: "smtp.example.com",
        EMAIL_FROM: "noreply@example.com",
        SMTP_USER: "smtp-user",
      }),
    ).toThrowError(/SMTP_USER/);

    const validSmtp = parseEmailServerEnv({
      NODE_ENV: "production",
      SMTP_HOST: "smtp.example.com",
      SMTP_PORT: "465",
      EMAIL_FROM: "SaaS Engine <noreply@example.com>",
      SMTP_USER: "smtp-user",
      SMTP_PASS: "smtp-secret-password",
    });
    expect(validSmtp.smtp).toEqual({
      host: "smtp.example.com",
      port: 465,
      secure: true,
      user: "smtp-user",
      pass: "smtp-secret-password",
    });
  });
});

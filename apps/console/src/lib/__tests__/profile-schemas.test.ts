import { describe, expect, it } from "vitest";
import { profileUpdateSchema } from "../profiles/schemas";

describe("Profile update Zod schema", () => {
  it("accepts valid displayName and https avatarUrl", () => {
    const parsed = profileUpdateSchema.safeParse({
      displayName: "  Alice Engineer  ",
      avatarUrl: "https://cdn.example.com/avatar.png",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({
        displayName: "Alice Engineer",
        avatarUrl: "https://cdn.example.com/avatar.png",
      });
    }
  });

  it("converts blank displayName and avatarUrl to null", () => {
    const parsed = profileUpdateSchema.safeParse({
      displayName: "   ",
      avatarUrl: "",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({
        displayName: null,
        avatarUrl: null,
      });
    }
  });

  it("rejects overly long display names and unsafe avatar URL protocols", () => {
    expect(
      profileUpdateSchema.safeParse({
        displayName: "x".repeat(121),
        avatarUrl: "",
      }).success,
    ).toBe(false);

    for (const unsafeUrl of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "ftp://files.example.com/avatar.png",
      "not-a-url",
    ]) {
      expect(
        profileUpdateSchema.safeParse({
          displayName: "Alice",
          avatarUrl: unsafeUrl,
        }).success,
      ).toBe(false);
    }
  });
});

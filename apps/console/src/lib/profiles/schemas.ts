import { z } from "zod";
import { isHttpUrl } from "../env";

export const profileUpdateSchema = z.object({
  displayName: z
    .string()
    .trim()
    .max(120, "Display name must be 120 characters or fewer.")
    .transform((value) => (value === "" ? null : value)),
  avatarUrl: z
    .string()
    .trim()
    .max(2048, "Avatar URL must be 2048 characters or fewer.")
    .refine((value) => value === "" || isHttpUrl(value), {
      message: "Avatar URL must start with http:// or https://.",
    })
    .transform((value) => (value === "" ? null : value)),
});

export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;

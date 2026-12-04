import { z } from "zod";
import { isSensitiveAuditMetadataKey } from "../platform/admin-permissions";
import { isSupportedIso4217Currency, MAX_UNIT_AMOUNT_MINOR, normalizeCurrencyCode } from "./plans";

export const subscriptionStatusSchema = z.enum([
  "pending",
  "trialing",
  "active",
  "past_due",
  "suspended",
  "canceled",
  "expired",
]);

export const subscriptionActorTypeSchema = z.enum([
  "organization_member",
  "platform_admin",
  "system",
]);

export const subscriptionEventTypeSchema = z
  .string()
  .trim()
  .min(3)
  .max(80)
  .regex(
    /^subscription\.[a-z0-9_]+$/,
    "Subscription event type must use subscription.<name> format.",
  );

export const subscriptionMetadataSchema = z
  .record(
    z.string().trim().min(1).max(48),
    z.union([z.string().max(160), z.number(), z.boolean(), z.null()]),
  )
  .refine(
    (record) =>
      Object.keys(record).length <= 16 &&
      Object.keys(record).every((key) => !isSensitiveAuditMetadataKey(key)),
    {
      message: "Subscription event metadata contains disallowed sensitive keys or exceeds limits.",
    },
  );

export const createSubscriptionInputSchema = z.object({
  organizationId: z.string().uuid("Invalid organization identifier."),
  productId: z.string().uuid("Invalid catalog product identifier."),
  initialStatus: z.enum(["pending", "trialing", "active"]).default("pending"),
  metadata: subscriptionMetadataSchema.optional(),
});

export const transitionSubscriptionOperationSchema = z.enum([
  "start_trial",
  "activate",
  "mark_past_due",
  "suspend",
  "schedule_cancel",
  "revert_cancel",
  "cancel_immediately",
  "finalize_cancel",
  "expire",
]);

export const transitionSubscriptionInputSchema = z.object({
  subscriptionId: z.string().uuid("Invalid subscription identifier."),
  operation: transitionSubscriptionOperationSchema,
  metadata: subscriptionMetadataSchema.optional(),
});

export const productPlanStatusSchema = z.enum(["draft", "published", "archived"]);
export const planPriceStatusSchema = z.enum(["draft", "published", "retired"]);
export const billingIntervalSchema = z.enum(["monthly", "annual"]);

export const planCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Plan code must be at least 2 characters.")
  .max(64, "Plan code must be at most 64 characters.")
  .regex(
    /^[a-z0-9][a-z0-9_-]{1,63}$/,
    "Plan code must start with a lowercase letter or digit and use lowercase letters, digits, hyphens, or underscores.",
  );

export const planNameSchema = z
  .string()
  .trim()
  .min(2, "Plan name must be at least 2 characters.")
  .max(120, "Plan name must be at most 120 characters.");

export const planDescriptionSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined || value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine((value) => value === null || value.length <= 1000, {
    message: "Plan description must be at most 1,000 characters.",
  });

export const planDisplayOrderSchema = z
  .number()
  .int("Display order must be a whole integer.")
  .min(0, "Display order cannot be negative.")
  .max(10_000, "Display order cannot exceed 10,000.");

export const currencyCodeSchema = z
  .string()
  .trim()
  .transform(normalizeCurrencyCode)
  .refine((code) => /^[A-Z]{3}$/.test(code), {
    message: "Currency code must be a 3-letter ISO 4217 alphabetic code.",
  })
  .refine(isSupportedIso4217Currency, {
    message: "Currency code must be an active ISO 4217 currency.",
  });

export const unitAmountMinorSchema = z
  .number()
  .int("Unit amount must be an integer in currency minor units.")
  .min(0, "Unit amount cannot be negative.")
  .max(MAX_UNIT_AMOUNT_MINOR, "Unit amount exceeds maximum supported commercial limit.");

const isoDatetimeWithOffsetSchema = z.iso.datetime({
  offset: true,
  message: "Timestamp must be an ISO-8601 datetime with timezone offset.",
});

export const optionalIsoDatetimeSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined || value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .pipe(z.union([z.null(), isoDatetimeWithOffsetSchema]));

function validateEffectiveWindow(
  value: { effectiveFrom: string | null; effectiveUntil: string | null },
  ctx: z.RefinementCtx,
): void {
  if (!value.effectiveFrom || !value.effectiveUntil) {
    return;
  }
  const fromMs = Date.parse(value.effectiveFrom);
  const untilMs = Date.parse(value.effectiveUntil);
  if (!Number.isFinite(fromMs) || !Number.isFinite(untilMs) || untilMs <= fromMs) {
    ctx.addIssue({
      code: "custom",
      path: ["effectiveUntil"],
      message: "Effective end timestamp must be strictly after effective start timestamp.",
    });
  }
}

export const createProductPlanInputSchema = z
  .object({
    productId: z.string().uuid("Invalid catalog product identifier."),
    code: planCodeSchema,
    name: planNameSchema,
    description: planDescriptionSchema,
    displayOrder: planDisplayOrderSchema.optional().default(0),
  })
  .strict();

export const optionalPatchPlanDescriptionSchema = z
  .union([z.string(), z.null()])
  .transform((value) => {
    if (value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine((value) => value === null || value.length <= 1000, {
    message: "Plan description must be at most 1,000 characters.",
  })
  .optional();

export const updateDraftProductPlanInputSchema = z
  .object({
    planId: z.string().uuid("Invalid product plan identifier."),
    name: planNameSchema.optional(),
    description: optionalPatchPlanDescriptionSchema,
    displayOrder: planDisplayOrderSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.name === undefined &&
      value.description === undefined &&
      value.displayOrder === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Provide at least one editable field (name, description, or displayOrder).",
      });
    }
  });

export const publishProductPlanInputSchema = z
  .object({
    planId: z.string().uuid("Invalid product plan identifier."),
  })
  .strict();

export const archiveProductPlanInputSchema = z
  .object({
    planId: z.string().uuid("Invalid product plan identifier."),
  })
  .strict();

export const createDraftPlanPriceInputSchema = z
  .object({
    planId: z.string().uuid("Invalid product plan identifier."),
    billingInterval: billingIntervalSchema,
    currency: currencyCodeSchema,
    unitAmountMinor: unitAmountMinorSchema,
    effectiveFrom: optionalIsoDatetimeSchema,
    effectiveUntil: optionalIsoDatetimeSchema,
  })
  .strict()
  .superRefine(validateEffectiveWindow);

export const updateDraftPlanPriceInputSchema = z
  .object({
    priceId: z.string().uuid("Invalid plan price identifier."),
    billingInterval: billingIntervalSchema,
    currency: currencyCodeSchema,
    unitAmountMinor: unitAmountMinorSchema,
    effectiveFrom: optionalIsoDatetimeSchema,
    effectiveUntil: optionalIsoDatetimeSchema,
  })
  .strict()
  .superRefine(validateEffectiveWindow);

export const publishPlanPriceInputSchema = z
  .object({
    priceId: z.string().uuid("Invalid plan price identifier."),
    effectiveFrom: optionalIsoDatetimeSchema,
  })
  .strict();

export const retirePlanPriceInputSchema = z
  .object({
    priceId: z.string().uuid("Invalid plan price identifier."),
  })
  .strict();

export const createOrganizationSubscriptionWithPlanInputSchema = z
  .object({
    organizationId: z.string().uuid("Invalid organization identifier."),
    productId: z.string().uuid("Invalid catalog product identifier."),
    planId: z.string().uuid("Invalid product plan identifier."),
    planPriceId: z.string().uuid("Invalid plan price identifier."),
    initialStatus: z.enum(["pending", "trialing", "active"]).optional().default("pending"),
    periodStartsAt: optionalIsoDatetimeSchema,
    periodEndsAt: optionalIsoDatetimeSchema,
    trialEndsAt: optionalIsoDatetimeSchema,
    metadata: subscriptionMetadataSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.periodStartsAt && value.periodEndsAt) {
      const startMs = Date.parse(value.periodStartsAt);
      const endMs = Date.parse(value.periodEndsAt);
      if (endMs <= startMs) {
        ctx.addIssue({
          code: "custom",
          path: ["periodEndsAt"],
          message: "Billing period end must be strictly after billing period start.",
        });
      }
    }

    if (value.initialStatus === "active" && value.periodEndsAt && !value.periodStartsAt) {
      ctx.addIssue({
        code: "custom",
        path: ["periodStartsAt"],
        message: "Provide periodStartsAt when specifying an explicit periodEndsAt.",
      });
    }
  });

export type CreateProductPlanInput = z.infer<typeof createProductPlanInputSchema>;
export type UpdateDraftProductPlanInput = z.infer<typeof updateDraftProductPlanInputSchema>;
export type PublishProductPlanInput = z.infer<typeof publishProductPlanInputSchema>;
export type ArchiveProductPlanInput = z.infer<typeof archiveProductPlanInputSchema>;
export type CreateDraftPlanPriceInput = z.infer<typeof createDraftPlanPriceInputSchema>;
export type UpdateDraftPlanPriceInput = z.infer<typeof updateDraftPlanPriceInputSchema>;
export type PublishPlanPriceInput = z.infer<typeof publishPlanPriceInputSchema>;
export type RetirePlanPriceInput = z.infer<typeof retirePlanPriceInputSchema>;
export type CreateOrganizationSubscriptionWithPlanInput = z.infer<
  typeof createOrganizationSubscriptionWithPlanInputSchema
>;

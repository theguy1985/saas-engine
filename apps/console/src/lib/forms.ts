import type { z } from "zod";

export interface FormActionState {
  status: "idle" | "success" | "error";
  message?: string;
  fieldErrors?: Record<string, string>;
  requiresEmailConfirmation?: boolean;
}

export const INITIAL_FORM_STATE: FormActionState = {
  status: "idle",
};

/**
 * Safely extracts a string field from FormData, returning an empty string for missing or File entries.
 */
export function readFormString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

/**
 * Extracts sanitized field-level error messages from a ZodError without echoing raw input.
 */
export function extractZodFieldErrors(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (typeof field === "string" && !(field in fieldErrors)) {
      fieldErrors[field] = issue.message;
    }
  }
  return fieldErrors;
}

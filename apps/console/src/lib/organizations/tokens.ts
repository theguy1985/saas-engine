import "server-only";

import crypto from "node:crypto";

export interface GeneratedInvitationToken {
  rawToken: string;
  tokenHash: string;
}

/**
 * Generates a 256-bit CSPRNG URL-safe invitation token and its SHA-256 hex digest.
 * Only `tokenHash` is persisted in PostgreSQL; `rawToken` is delivered solely to the invitee.
 */
export function generateInvitationToken(): GeneratedInvitationToken {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashInvitationToken(rawToken);
  return { rawToken, tokenHash };
}

/**
 * Computes the SHA-256 lowercase hex digest of an invitation token.
 */
export function hashInvitationToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

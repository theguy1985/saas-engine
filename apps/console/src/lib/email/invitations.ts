import "server-only";

import net from "node:net";
import tls from "node:tls";
import { getEmailServerEnv, type SmtpRuntimeConfig } from "../env.server";
import type { InvitableRole } from "../organizations/roles";

export interface InvitationEmailPayload {
  to: string;
  organizationName: string;
  organizationSlug: string;
  role: InvitableRole;
  acceptUrl: string;
  expiresAt: string;
}

export interface EmailDeliveryResult {
  delivered: boolean;
  transport: "smtp" | "mailpit" | "none";
  reason?: string;
}

interface ParsedSender {
  email: string;
  name?: string;
}

function parseFromHeader(rawFrom: string): ParsedSender {
  const angleMatch = rawFrom.match(/^\s*(.*?)\s*<([^<>\s]+@[^<>\s]+)>\s*$/);
  if (angleMatch?.[2]) {
    const name = angleMatch[1]?.replace(/^"|"$/g, "").trim();
    return name ? { name, email: angleMatch[2].trim() } : { email: angleMatch[2].trim() };
  }
  return { email: rawFrom.trim() };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildInvitationEmailMessage(payload: InvitationEmailPayload): {
  subject: string;
  text: string;
  html: string;
} {
  const subject = `You're invited to join ${payload.organizationName}`;
  const expiryLabel = new Date(payload.expiresAt).toUTCString();

  const text = [
    `You have been invited to join ${payload.organizationName} (${payload.organizationSlug}) as ${payload.role}.`,
    "",
    `Accept your invitation here:`,
    payload.acceptUrl,
    "",
    `This invitation expires on ${expiryLabel}.`,
    "If you were not expecting this invitation, you can safely ignore this message.",
  ].join("\n");

  const html = [
    `<p>You have been invited to join <strong>${escapeHtml(payload.organizationName)}</strong> (<code>${escapeHtml(payload.organizationSlug)}</code>) as <strong>${escapeHtml(payload.role)}</strong>.</p>`,
    `<p><a href="${escapeHtml(payload.acceptUrl)}">Accept invitation</a></p>`,
    `<p>Or copy this URL into your browser:<br /><code>${escapeHtml(payload.acceptUrl)}</code></p>`,
    `<p>This invitation expires on ${escapeHtml(expiryLabel)}.</p>`,
  ].join("\n");

  return { subject, text, html };
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

async function readSmtpResponse(
  socket: net.Socket | tls.TLSSocket,
  bufferRef: { value: string },
): Promise<{ code: number; lines: string[] }> {
  return new Promise((resolve, reject) => {
    const lines: string[] = [];

    const onData = (chunk: Buffer) => {
      bufferRef.value += chunk.toString("utf8");
      while (true) {
        const newlineIdx = bufferRef.value.indexOf("\r\n");
        if (newlineIdx === -1) {
          break;
        }
        const line = bufferRef.value.slice(0, newlineIdx);
        bufferRef.value = bufferRef.value.slice(newlineIdx + 2);
        lines.push(line);

        if (/^\d{3} /.test(line)) {
          cleanup();
          resolve({ code: Number(line.slice(0, 3)), lines });
          return;
        }
      }
    };

    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };

    const onClose = () => {
      cleanup();
      reject(new Error("SMTP connection closed unexpectedly."));
    };

    const cleanup = () => {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
    };

    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
  });
}

async function sendSmtpCommand(
  socket: net.Socket | tls.TLSSocket,
  bufferRef: { value: string },
  command: string,
  expectedCodes: number[],
): Promise<{ code: number; lines: string[] }> {
  const responsePromise = readSmtpResponse(socket, bufferRef);
  socket.write(`${command}\r\n`);
  const response = await responsePromise;
  if (!expectedCodes.includes(response.code)) {
    throw new Error(`SMTP command failed with status ${response.code}`);
  }
  return response;
}

async function sendViaSmtp(
  config: SmtpRuntimeConfig,
  emailFrom: string,
  payload: InvitationEmailPayload,
): Promise<void> {
  const sender = parseFromHeader(emailFrom);
  const { subject, text } = buildInvitationEmailMessage(payload);
  const bufferRef = { value: "" };

  let socket: net.Socket | tls.TLSSocket = config.secure
    ? tls.connect({ host: config.host, port: config.port, servername: config.host })
    : net.createConnection({ host: config.host, port: config.port });

  socket.setTimeout(8000, () => {
    socket.destroy(new Error("SMTP connection timed out."));
  });

  try {
    const greeting = await readSmtpResponse(socket, bufferRef);
    if (greeting.code !== 220) {
      throw new Error(`Unexpected SMTP greeting ${greeting.code}`);
    }

    await sendSmtpCommand(socket, bufferRef, "EHLO saas-engine.local", [250]);

    if (!config.secure && config.port !== 25 && config.port !== 1025) {
      await sendSmtpCommand(socket, bufferRef, "STARTTLS", [220]);
      socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const tlsSocket = tls.connect({ socket, host: config.host, servername: config.host }, () =>
          resolve(tlsSocket),
        );
        tlsSocket.once("error", reject);
      });
      bufferRef.value = "";
      await sendSmtpCommand(socket, bufferRef, "EHLO saas-engine.local", [250]);
    }

    if (config.user && config.pass) {
      const credentials = Buffer.from(`\0${config.user}\0${config.pass}`, "utf8").toString(
        "base64",
      );
      await sendSmtpCommand(socket, bufferRef, `AUTH PLAIN ${credentials}`, [235]);
    }

    await sendSmtpCommand(
      socket,
      bufferRef,
      `MAIL FROM:<${sanitizeHeaderValue(sender.email)}>`,
      [250],
    );
    await sendSmtpCommand(
      socket,
      bufferRef,
      `RCPT TO:<${sanitizeHeaderValue(payload.to)}>`,
      [250, 251],
    );
    await sendSmtpCommand(socket, bufferRef, "DATA", [354]);

    const rawBody = [
      `From: ${sanitizeHeaderValue(emailFrom)}`,
      `To: ${sanitizeHeaderValue(payload.to)}`,
      `Subject: ${sanitizeHeaderValue(subject)}`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "",
      text.replace(/^\./gm, ".."),
      ".",
    ].join("\r\n");

    await sendSmtpCommand(socket, bufferRef, rawBody, [250]);
    await sendSmtpCommand(socket, bufferRef, "QUIT", [221]).catch(() => undefined);
  } finally {
    socket.destroy();
  }
}

async function sendViaMailpit(
  mailpitUrl: string,
  emailFrom: string,
  payload: InvitationEmailPayload,
): Promise<void> {
  const sender = parseFromHeader(emailFrom);
  const { subject, text, html } = buildInvitationEmailMessage(payload);

  const response = await fetch(`${mailpitUrl.replace(/\/+$/, "")}/api/v1/send`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      From: sender.name ? { Email: sender.email, Name: sender.name } : { Email: sender.email },
      To: [{ Email: payload.to }],
      Subject: subject,
      Text: text,
      HTML: html,
    }),
    signal: AbortSignal.timeout(5000),
  });

  if (!response.ok) {
    throw new Error(`Mailpit responded with HTTP ${response.status}`);
  }
}

/**
 * Delivers an organization invitation email via configured production SMTP or
 * local Supabase Mailpit. Kept strictly separate from invitation authorization.
 */
export async function sendOrganizationInvitationEmail(
  payload: InvitationEmailPayload,
): Promise<EmailDeliveryResult> {
  try {
    const env = getEmailServerEnv();

    if (env.smtp) {
      await sendViaSmtp(env.smtp, env.emailFrom, payload);
      return { delivered: true, transport: "smtp" };
    }

    const mailpitUrl =
      env.mailpitUrl ?? (env.nodeEnv !== "production" ? "http://127.0.0.1:54324" : null);

    if (mailpitUrl) {
      await sendViaMailpit(mailpitUrl, env.emailFrom, payload);
      return { delivered: true, transport: "mailpit" };
    }

    return {
      delivered: false,
      transport: "none",
      reason: "Production SMTP settings are not configured.",
    };
  } catch (error) {
    console.warn("[email] Invitation email delivery failed", {
      reason: error instanceof Error ? error.message : "unknown_error",
    });
    return {
      delivered: false,
      transport: "none",
      reason: "Invitation email delivery failed. Check email/SMTP configuration.",
    };
  }
}

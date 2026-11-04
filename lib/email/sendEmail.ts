import "server-only";
import type { EmailIdentityCategory } from "@/lib/email/identityConfig";

import {
  SANDBOX_RECIPIENT_MISSING_MESSAGE,
  formatSandboxRecipientWarning,
  isSandboxRecipientAllowed,
  normalizeEmailAddress,
  SANDBOX_FROM_EMAIL,
} from "@/lib/email/constants";
import { sanitizeReplyToAddress, validateFormattedFromIdentity } from "@/lib/email/emailValidation";
import {
  EMAIL_SENDER_MISCONFIGURED_MESSAGE,
  getEmailSender,
  isSandboxEmailSenderActive,
  logEmailSenderDev,
  parseEmailSenderAddress,
  resolveResendSender,
} from "@/lib/email/getEmailSender";
import {
  isResendConfigured as isResendConfiguredImpl,
  resolveEmailProvider as resolveEmailProviderImpl,
} from "@/lib/email/resolveEmailProvider";

export {
  SANDBOX_RECIPIENT_MISSING_MESSAGE,
  formatSandboxRecipientWarning,
  isSandboxRecipientAllowed,
  getEmailSender,
  EMAIL_SENDER_MISCONFIGURED_MESSAGE,
};

export type EmailAttachment = {
  filename: string;
  content: Buffer | string;
  contentType?: string;
};

export type SendEmailInput = {
  /** Application category; never derived from recipient or workspace sender input. */
  category?: EmailIdentityCategory;
  to: string | string[];
  subject: string;
  html?: string;
  text?: string;
  /** Ignored for Resend — use central identity config. Kept for SMTP callers. */
  from?: string;
  fromName?: string | null;
  fromEmail?: string | null;
  /** Validated Reply-To address(es). Never derived from unvalidated visitor input here. */
  replyTo?: string | string[];
  attachments?: EmailAttachment[];
  /** Stable logical notification key; every provider retry uses the same payload. */
  idempotencyKey?: string;
  /** Internal durable request snapshot; ordinary callers retain central identity. */
  frozenFrom?: string;
};

export type SendEmailResult = {
  success: boolean;
  messageId?: string;
  error?: string;
  uncertain?: boolean;
};

const EMAIL_TIMEOUT_MS = 9000;
const ATTACHMENT_EMAIL_TIMEOUT_MS = 60000;

export function isSandboxSenderActive(): boolean {
  return isSandboxEmailSenderActive();
}

export function getResendTestRecipientEmail(): string | null {
  const email = process.env.RESEND_TEST_RECIPIENT_EMAIL?.trim();
  return email || null;
}

export function validateSandboxRecipient(recipientEmail: string): string | null {
  if (!isSandboxSenderActive()) {
    return null;
  }

  const testRecipientEmail = getResendTestRecipientEmail();
  if (!testRecipientEmail) {
    return SANDBOX_RECIPIENT_MISSING_MESSAGE;
  }

  if (isSandboxRecipientAllowed(recipientEmail, testRecipientEmail)) {
    return null;
  }

  return formatSandboxRecipientWarning(testRecipientEmail);
}

/** @deprecated Legacy uncategorized sender helper. Kept for compatibility. */
export function resolveFromEmail(_options?: { fromEmail?: string | null }): string {
  return parseEmailSenderAddress(getEmailSender()) ?? SANDBOX_FROM_EMAIL;
}

/** @deprecated Legacy uncategorized sender helper. Kept for compatibility. */
export function resolveFromAddress(_options?: {
  from?: string;
  fromName?: string | null;
  fromEmail?: string | null;
}): string {
  const sender = resolveResendSender();
  return sender.ok ? sender.from : getEmailSender();
}

export function isResendConfigured(): boolean {
  return isResendConfiguredImpl();
}

/** Prefer Resend when configured unless workspace explicitly chose SMTP. */
export function resolveEmailProvider(settingsProvider?: string | null): "resend" | "smtp" {
  return resolveEmailProviderImpl(settingsProvider);
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveReplyToHeader(
  replyTo: string | string[] | undefined
): string[] | undefined {
  if (!replyTo) {
    return undefined;
  }

  const values = Array.isArray(replyTo) ? replyTo : [replyTo];
  const sanitized: string[] = [];

  for (const value of values) {
    const address = sanitizeReplyToAddress(value);
    if (!address) {
      return undefined;
    }
    sanitized.push(address);
  }

  return sanitized.length > 0 ? sanitized : undefined;
}

export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return {
      success: false,
      error: "RESEND_API_KEY is missing. Email sending is not configured.",
    };
  }

  const sender = resolveResendSender(input.category);
  if (!sender.ok) {
    return { success: false, error: sender.error };
  }

  if (input.frozenFrom && !validateFormattedFromIdentity(input.frozenFrom)) return { success: false, error: "Invalid durable sender identity" };
  const from = input.frozenFrom ?? sender.from;
  logEmailSenderDev(from);

  const { Resend } = await import("resend");
  const resend = new Resend(apiKey);

  const to = Array.isArray(input.to) ? input.to : [input.to];
  const attachments = input.attachments?.length
    ? input.attachments.map((attachment) => {
        const content = Buffer.isBuffer(attachment.content)
          ? attachment.content
          : Buffer.from(attachment.content);

        return {
          filename: attachment.filename,
          content,
          contentType: attachment.contentType ?? "application/octet-stream",
        };
      })
    : undefined;

  const timeoutMs = attachments?.length ? ATTACHMENT_EMAIL_TIMEOUT_MS : EMAIL_TIMEOUT_MS;

  const replyTo = resolveReplyToHeader(input.replyTo);
  if (input.replyTo && !replyTo) {
    return {
      success: false,
      error: "Reply-To address is not configured correctly.",
    };
  }

  const sendPromise =
    input.html != null && input.html !== ""
      ? resend.emails.send({
          from,
          to,
          subject: input.subject,
          html: input.html,
          ...(input.text ? { text: input.text } : {}),
          ...(replyTo ? { replyTo } : {}),
          ...(attachments ? { attachments } : {}),
        }, input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined)
      : resend.emails.send({
          from,
          to,
          subject: input.subject,
          text: input.text ?? "",
          ...(replyTo ? { replyTo } : {}),
          ...(attachments ? { attachments } : {}),
        }, input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined);

  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutTimer = setTimeout(
      () => reject(new Error(`Email send timeout (${Math.round(timeoutMs / 1000)}s)`)),
      timeoutMs
    );
  });

  try {
    const { data, error } = await Promise.race([sendPromise, timeoutPromise]);

    if (error) {
      return {
        success: false,
        error: error.message || "Resend API error",
        uncertain: error.statusCode == null || error.statusCode >= 500 || error.statusCode === 409,
      };
    }

    return {
      success: true,
      messageId: data?.id,
      uncertain: !data?.id,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to send email",
      uncertain: true,
    };
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer);
  }
}

/** Small retry for transient Resend/network errors (optional helper). */
export async function sendEmailWithRetry(
  input: SendEmailInput,
  attempts = 2
): Promise<SendEmailResult> {
  let lastResult: SendEmailResult = {
    success: false,
    error: "Failed to send email",
  };

  for (let attempt = 1; attempt <= attempts; attempt++) {
    lastResult = await sendEmail(input);
    if (lastResult.success) {
      return lastResult;
    }
    if (attempt < attempts) {
      await delay(200 * attempt);
    }
  }

  return lastResult;
}

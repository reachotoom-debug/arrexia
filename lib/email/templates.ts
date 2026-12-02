/**
 * Shared transactional email HTML/text templates.
 * Email-client safe: inline styles, table layout, absolute image URLs.
 */

import { extractFirstName } from "@/lib/actions/morningGreeting";
import { COLLECTION_MESSAGE_ALREADY_PAID_DISCLAIMER } from "@/lib/collections/collectionMessageFormat";
import { getConfiguredAppUrl } from "@/lib/config/appUrl";
import { formatDateOnlyField } from "@/lib/datetime/formatDateTime";
import { normalizeCalendarDateString } from "@/lib/reminders/calendarOverdue";
import { differenceCalendarDays } from "@/lib/reminders/ruleTrigger";

const NAVY = "#0f172a";
const BLUE = "#2563eb";
const BG = "#f8fafc";
const BORDER = "#e2e8f0";
const MUTED = "#64748b";
const SUBTLE = "#94a3b8";
const FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MAX_WIDTH = 600;
const APP_DOMAIN = "arrexia.app";
const ARREXIA_EMAIL_LOGO_URL = "https://arrexia.app/brand/arrexia-logo-email.png";

/** @deprecated Use renderFooter() output instead. Kept for callers that reference the constant. */
export const PLATFORM_EMAIL_FOOTER = "Powered by Arrexia";

export type EmailBadge =
  | "invoice"
  | "payment_reminder"
  | "test_email"
  | "newsletter"
  | "trial_lifecycle";

const BADGE_LABELS: Record<EmailBadge, string> = {
  invoice: "INVOICE",
  payment_reminder: "PAYMENT REMINDER",
  test_email: "TEST EMAIL",
  newsletter: "NEWSLETTER",
  trial_lifecycle: "ACCOUNT",
};

const LEGACY_BRAND_PATTERN = /flowcollect/gi;
const LEADING_GREETING_PATTERN = /^\s*(dear|hi|hello)\s+[^\n,]+,?\s*\n+/i;
const TRAILING_CLOSING_PATTERN =
  /\n\s*(thank you|thanks|best regards|kind regards|sincerely|regards|yours truly),?\s*(?:\n[^\n]+)?\s*$/i;

export type SummaryRow = {
  label: string;
  value: string | null | undefined;
};

export type EmailShellOptions = {
  businessName: string;
  logoUrl?: string | null;
  badge: EmailBadge;
  greeting: string;
  mainMessage: string;
  summaryRows?: SummaryRow[];
  infoBoxNote?: string;
  paymentInstructions?: string | null;
  ctaButton?: { label: string; url: string } | null;
};

export function escapeHtml(value: string | null | undefined): string {
  if (value == null) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function plainMultilineToHtml(text: string): string {
  return escapeHtml(text).replace(/\r\n/g, "\n").replace(/\n/g, "<br />");
}

function formatDisplayDatePlain(value: string | null | undefined): string {
  if (!value) return "—";

  const dateOnlyMatch = value.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  if (dateOnlyMatch) {
    return formatDateOnlyField(value);
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatDisplayDate(value: string | null | undefined): string {
  return escapeHtml(formatDisplayDatePlain(value));
}

/** Resolve relative asset paths to absolute URLs for email clients. */
export function resolveEmailImageUrl(url: string | null | undefined): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  if (trimmed.startsWith("/")) {
    return `${getConfiguredAppUrl()}${trimmed}`;
  }

  return null;
}

function getArrexiaEmailLogoUrl(): string {
  return ARREXIA_EMAIL_LOGO_URL;
}

function deriveInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "A";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

/** Strip legacy branding, greetings, and sign-offs from template body before the HTML shell wraps it. */
export function sanitizeReminderMainMessage(message: string): string {
  let text = message
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p[^>]*>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\r\n/g, "\n");

  text = text.replace(LEGACY_BRAND_PATTERN, "");
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  text = text.replace(LEADING_GREETING_PATTERN, "");
  text = text.replace(TRAILING_CLOSING_PATTERN, "");

  return text.replace(/\n{3,}/g, "\n\n").trim();
}

export function renderEmailHeader(options: {
  businessName: string;
  logoUrl?: string | null;
}): string {
  const businessName = escapeHtml(options.businessName);
  const resolvedLogo = resolveEmailImageUrl(options.logoUrl);
  const initials = escapeHtml(deriveInitials(options.businessName));

  const avatarCell = resolvedLogo
    ? `<img src="${escapeHtml(resolvedLogo)}" alt="" width="48" height="48" style="display:block;width:48px;height:48px;border-radius:8px;object-fit:contain;border:0;" />`
    : `<table role="presentation" width="48" height="48" cellspacing="0" cellpadding="0" style="width:48px;height:48px;border-radius:8px;background-color:#eff6ff;">
        <tr>
          <td align="center" valign="middle" style="width:48px;height:48px;border-radius:8px;font-size:16px;font-weight:700;color:${BLUE};line-height:48px;">
            ${initials}
          </td>
        </tr>
      </table>`;

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
      <tr>
        <td width="48" valign="middle" style="width:48px;padding-right:16px;vertical-align:middle;">
          ${avatarCell}
        </td>
        <td valign="middle" style="vertical-align:middle;">
          <div style="font-size:30px;font-weight:700;color:${NAVY};line-height:1.2;letter-spacing:-0.02em;">
            ${businessName}
          </div>
        </td>
      </tr>
    </table>`;
}

export function renderEmailBadge(badge: EmailBadge): string {
  const label = escapeHtml(BADGE_LABELS[badge]);

  return `
    <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;">
      <tr>
        <td style="padding:6px 12px;border-radius:999px;background-color:#eff6ff;color:${BLUE};font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;">
          ${label}
        </td>
      </tr>
    </table>`;
}

export function renderSummaryTable(rows: SummaryRow[]): string {
  const visible = rows.filter((row) => row.value != null && row.value !== "");
  if (visible.length === 0) return "";

  const rowsHtml = visible
    .map(
      (row, index) => `
        <tr>
          <td style="padding:12px 0;${index < visible.length - 1 ? `border-bottom:1px solid ${BORDER};` : ""}font-size:14px;color:${MUTED};width:44%;vertical-align:top;line-height:1.5;">
            ${escapeHtml(row.label)}
          </td>
          <td style="padding:12px 0;${index < visible.length - 1 ? `border-bottom:1px solid ${BORDER};` : ""}font-size:14px;color:${NAVY};font-weight:600;text-align:right;vertical-align:top;line-height:1.5;">
            ${escapeHtml(row.value)}
          </td>
        </tr>`
    )
    .join("");

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:28px 0 0 0;border:1px solid ${BORDER};border-radius:12px;background-color:#ffffff;overflow:hidden;">
      <tr>
        <td style="padding:4px 20px 8px 20px;background-color:${BG};">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            ${rowsHtml}
          </table>
        </td>
      </tr>
    </table>`;
}

function buildSummaryRowsText(rows: SummaryRow[]): string {
  const visible = rows.filter((row) => row.value != null && row.value !== "");
  if (visible.length === 0) return "";
  return `\n\n${visible.map((row) => `${row.label}: ${row.value}`).join("\n")}`;
}

export function renderInfoBox(note: string | null | undefined): string {
  const trimmed = note?.trim();
  if (!trimmed) return "";

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:28px 0 0 0;">
      <tr>
        <td style="padding:16px 18px;border:1px solid #dbeafe;border-left:4px solid ${BLUE};background-color:#eff6ff;border-radius:10px;font-size:14px;line-height:1.65;color:${NAVY};">
          ${escapeHtml(trimmed)}
        </td>
      </tr>
    </table>`;
}

/** Reusable CTA button — returns empty output when URL is missing or not public-safe. */
export function renderEmailButton(
  label: string,
  url: string | null | undefined
): { html: string; text: string } {
  const trimmedUrl = url?.trim();
  if (!trimmedUrl) {
    return { html: "", text: "" };
  }

  const safeUrl = escapeHtml(trimmedUrl);
  const safeLabel = escapeHtml(label);

  const html = `
    <table role="presentation" cellspacing="0" cellpadding="0" style="margin:28px 0 0 0;">
      <tr>
        <td align="left" bgcolor="${BLUE}" style="border-radius:8px;background-color:${BLUE};">
          <a href="${safeUrl}" target="_blank" style="display:inline-block;padding:12px 18px;font-size:14px;font-weight:600;line-height:1;color:#ffffff;text-decoration:none;border-radius:8px;">
            ${safeLabel}
          </a>
        </td>
      </tr>
    </table>`;

  return { html, text: `\n${label}: ${trimmedUrl}` };
}

export function renderSignature(businessName: string): { html: string; text: string } {
  const safeName = escapeHtml(businessName);

  return {
    html: `
      <p style="margin:32px 0 0 0;font-size:15px;line-height:1.6;color:#334155;">
        Thank you,<br />
        <span style="font-weight:600;color:${NAVY};">${safeName}</span>
      </p>`,
    text: `Thank you,\n${businessName}`,
  };
}

export function renderFooter(): { html: string; text: string } {
  const logoUrl = escapeHtml(getArrexiaEmailLogoUrl());
  const appUrl = escapeHtml(`https://${APP_DOMAIN}`);

  const html = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:30px 0 0 0;border-top:1px solid ${BORDER};">
      <tr>
        <td align="center" style="padding:28px 24px 24px 24px;background-color:#fafbfc;">
          <p style="margin:0 0 12px 0;font-size:11px;line-height:1.4;color:${SUBTLE};letter-spacing:0.08em;text-transform:uppercase;font-weight:600;">
            Powered by
          </p>
          <img src="${logoUrl}" alt="Arrexia" width="145" style="display:block;margin:0 auto;height:auto;border:0;outline:none;text-decoration:none;" />
          <a href="${appUrl}" style="font-size:13px;line-height:1.5;color:${MUTED};text-decoration:none;font-weight:500;">
            ${APP_DOMAIN}
          </a>
        </td>
      </tr>
    </table>`;

  return {
    html,
    text: `Powered by Arrexia\n${APP_DOMAIN}`,
  };
}

export function renderEmailShell(options: EmailShellOptions): { html: string; text: string } {
  const badgeLabel = BADGE_LABELS[options.badge];
  const greeting = escapeHtml(options.greeting);
  const mainMessageHtml = plainMultilineToHtml(options.mainMessage);
  const summaryRows = options.summaryRows ?? [];
  const summaryHtml = renderSummaryTable(summaryRows);
  const infoBoxHtml = renderInfoBox(options.infoBoxNote);
  const paymentInstructions = options.paymentInstructions?.trim().replace(/\r\n?/g, "\n");
  const button = renderEmailButton(
    options.ctaButton?.label ?? "View Invoice",
    options.ctaButton?.url
  );
  const signature = renderSignature(options.businessName);
  const footer = renderFooter();
  const header = renderEmailHeader({
    businessName: options.businessName,
    logoUrl: options.logoUrl,
  });
  const badge = renderEmailBadge(options.badge);

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${escapeHtml(badgeLabel)}</title>
</head>
<body style="margin:0;padding:0;background-color:${BG};font-family:${FONT};color:${NAVY};">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:${BG};padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:${MAX_WIDTH}px;background-color:#ffffff;border:1px solid ${BORDER};border-radius:16px;overflow:hidden;">
          <tr>
            <td style="padding:32px 32px 28px 32px;border-bottom:1px solid ${BORDER};">
              ${header}
            </td>
          </tr>
          <tr>
            <td style="padding:32px 32px 8px 32px;">
              ${badge}
              <p style="margin:0 0 16px 0;font-size:16px;line-height:1.6;color:${NAVY};font-weight:500;">${greeting}</p>
              <p style="margin:0;font-size:15px;line-height:1.75;color:#334155;">${mainMessageHtml}</p>
              ${summaryHtml}
              ${infoBoxHtml}
              ${paymentInstructions ? `<p style="margin:20px 0 0;font-size:15px;line-height:1.75;color:#334155;"><strong>Payment instructions</strong><br />${plainMultilineToHtml(paymentInstructions)}</p>` : ""}
              ${button.html}
              ${signature.html}
            </td>
          </tr>
          <tr>
            <td style="padding:0;">
              ${footer.html}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textBeforePayment = [
    options.businessName,
    badgeLabel,
    "",
    options.greeting,
    options.mainMessage,
    buildSummaryRowsText(summaryRows),
    options.infoBoxNote?.trim() ? `\n${options.infoBoxNote.trim()}` : "",
  ];
  const textAfterPayment = [
    button.text,
    signature.text,
    "",
    footer.text,
  ];
  const formatText = (lines: string[]) => lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const text = paymentInstructions
    ? [
        formatText(textBeforePayment),
        `Payment instructions\n${paymentInstructions}`,
        formatText(textAfterPayment),
      ].join("\n\n")
    : formatText([...textBeforePayment, "", ...textAfterPayment]);

  return { html, text };
}

export type InvoiceEmailOptions = {
  businessName: string;
  logoUrl?: string | null;
  clientName: string;
  invoiceNumber: string;
  issueDate?: string | null;
  dueDate?: string | null;
  totalAmount: string;
  amountPaid?: string | null;
  outstandingAmount?: string | null;
  notes?: string | null;
  /** Optional public-safe invoice URL for future CTA support. */
  invoiceViewUrl?: string | null;
};

export function renderInvoiceEmail(
  options: InvoiceEmailOptions
): { html: string; text: string; subject: string } {
  const subject = `Invoice #${options.invoiceNumber} from ${options.businessName}`;
  const summaryRows: SummaryRow[] = [
    { label: "Invoice number", value: options.invoiceNumber },
    { label: "Issue date", value: formatDisplayDate(options.issueDate) },
    { label: "Due date", value: formatDisplayDate(options.dueDate) },
    { label: "Total amount", value: options.totalAmount },
  ];

  if (options.amountPaid != null && options.amountPaid !== "") {
    summaryRows.push({ label: "Amount paid", value: options.amountPaid });
  }
  if (options.outstandingAmount != null && options.outstandingAmount !== "") {
    summaryRows.push({ label: "Outstanding amount", value: options.outstandingAmount });
  }

  let mainMessage = `Please find attached invoice #${options.invoiceNumber}.`;
  if (options.notes?.trim()) {
    mainMessage += `\n\n${options.notes.trim()}`;
  }

  const rendered = renderEmailShell({
    businessName: options.businessName,
    logoUrl: options.logoUrl,
    badge: "invoice",
    greeting: `Dear ${options.clientName},`,
    mainMessage,
    summaryRows,
    infoBoxNote: "Please review the attached PDF invoice.",
    ctaButton: options.invoiceViewUrl
      ? { label: "View Invoice", url: options.invoiceViewUrl }
      : null,
  });

  return { ...rendered, subject };
}

export type ReminderEmailOptions = {
  businessName: string;
  logoUrl?: string | null;
  clientName: string | null;
  paymentInstructions?: string | null;
  invoiceNumber: string;
  dueDate?: string | null;
  referenceDate?: string | null;
  totalAmount?: string | null;
  outstandingAmount?: string | null;
  daysOverdue?: number | null;
  mainMessage?: string | null;
  /** Optional public-safe invoice URL for future CTA support. */
  invoiceViewUrl?: string | null;
};

function buildDefaultReminderMainMessage(options: ReminderEmailOptions): string {
  const invoice = `invoice #${options.invoiceNumber}`;
  const dueDate = normalizeCalendarDateString(options.dueDate);
  const referenceDate = normalizeCalendarDateString(options.referenceDate);
  const daysPastDue = referenceDate && dueDate
    ? differenceCalendarDays(referenceDate, dueDate)
    : options.daysOverdue ?? 0;
  let message = `Payment reminder for ${invoice}.`;

  if (dueDate && daysPastDue != null && daysPastDue > 0) {
    message = `Payment for ${invoice} is ${daysPastDue} day${daysPastDue === 1 ? "" : "s"} overdue.`;
  } else if (dueDate && referenceDate && daysPastDue === 0) {
    message = `Payment for ${invoice} is due today.`;
  } else if (dueDate && referenceDate && daysPastDue != null && daysPastDue < 0) {
    message = `Payment for ${invoice} is due on ${formatDisplayDatePlain(dueDate)}.`;
  }

  return `${message}\n\n${COLLECTION_MESSAGE_ALREADY_PAID_DISCLAIMER}`;
}

export function renderReminderEmail(
  options: ReminderEmailOptions
): { html: string; text: string; subject: string } {
  const subject = `Payment reminder: Invoice #${options.invoiceNumber}`;
  const rawMainMessage = options.mainMessage?.trim() || buildDefaultReminderMainMessage(options);
  const mainMessage = sanitizeReminderMainMessage(rawMainMessage);

  const summaryRows: SummaryRow[] = [
    { label: "Invoice number", value: options.invoiceNumber },
    { label: "Due date", value: formatDisplayDate(options.dueDate) },
  ];

  if (options.totalAmount != null && options.totalAmount !== "") {
    summaryRows.push({ label: "Total amount", value: options.totalAmount });
  }
  if (options.outstandingAmount != null && options.outstandingAmount !== "") {
    summaryRows.push({ label: "Outstanding amount", value: options.outstandingAmount });
  }
  if (options.daysOverdue != null && options.daysOverdue > 0) {
    summaryRows.push({
      label: "Days overdue",
      value: String(options.daysOverdue),
    });
  }

  const rendered = renderEmailShell({
    businessName: options.businessName,
    logoUrl: options.logoUrl,
    badge: "payment_reminder",
    greeting: options.clientName ? `Hello ${options.clientName},` : "Hello,",
    mainMessage,
    summaryRows,
    paymentInstructions: options.paymentInstructions,
    ctaButton: options.invoiceViewUrl
      ? { label: "View Invoice", url: options.invoiceViewUrl }
      : null,
  });

  return { ...rendered, subject };
}

export type TestEmailOptions = {
  businessName: string;
  logoUrl?: string | null;
};

export function renderTestEmail(
  options: TestEmailOptions
): { html: string; text: string; subject: string } {
  const rendered = renderEmailShell({
    businessName: options.businessName,
    logoUrl: options.logoUrl,
    badge: "test_email",
    greeting: "Hello,",
    mainMessage:
      "This is a test email from your Arrexia workspace. If you received this message, email delivery is configured correctly.",
    infoBoxNote: "No action is required. You can continue sending invoices and reminders as usual.",
  });

  return {
    ...rendered,
    subject: "Arrexia email test",
  };
}

export function renderNewsletterWelcomeEmail(): { html: string; text: string } {
  const blogUrl = `${getConfiguredAppUrl()}/blog`;

  return renderEmailShell({
    businessName: "Arrexia",
    logoUrl: ARREXIA_EMAIL_LOGO_URL,
    badge: "newsletter",
    greeting: "Hello,",
    mainMessage:
      "Thank you for subscribing to Arrexia updates.\n\nYou'll receive occasional practical guidance on accounts receivable, invoices, payment reminders, and cash flow.",
    ctaButton: {
      label: "Visit the blog",
      url: blogUrl,
    },
    infoBoxNote: "You are receiving this because you subscribed to Arrexia updates.",
  });
}

export type TrialLifecycleEmailContext = {
  workspaceName: string;
  trialEndsAt: string | null;
  workspaceUrl: string;
  billingUrl: string;
  ownerDisplayName?: string | null;
};

export function renderTrialLifecycleGreeting(ownerDisplayName?: string | null): string {
  const firstName = extractFirstName(ownerDisplayName);
  return firstName ? `Hello ${firstName},` : "Hello,";
}

function renderTrialLifecycleShell(
  context: TrialLifecycleEmailContext,
  mainMessage: string,
  options?: {
    summaryRows?: SummaryRow[];
    infoBoxNote?: string;
    ctaLabel?: string;
    ctaUrl?: string;
  }
): { html: string; text: string } {
  return renderEmailShell({
    businessName: "Arrexia",
    logoUrl: ARREXIA_EMAIL_LOGO_URL,
    badge: "trial_lifecycle",
    greeting: renderTrialLifecycleGreeting(context.ownerDisplayName),
    mainMessage,
    summaryRows: options?.summaryRows,
    infoBoxNote: options?.infoBoxNote,
    ctaButton: {
      label: options?.ctaLabel ?? "Open workspace",
      url: options?.ctaUrl ?? context.workspaceUrl,
    },
  });
}

export function renderTrialStartedEmail(context: TrialLifecycleEmailContext): {
  html: string;
  text: string;
  subject: string;
} {
  const rendered = renderTrialLifecycleShell(
    context,
    [
      `Welcome to Arrexia — your ${context.trialEndsAt ? "14-day" : ""} free trial is now active for ${context.workspaceName}.`,
      "",
      "Arrexia helps you send invoices, track payments, and follow up on overdue balances with organized collections workflows.",
      "",
      "A good first step: add a client, create your first invoice, and review reminder settings when you're ready to automate follow-up.",
    ].join("\n"),
    {
      summaryRows: context.trialEndsAt
        ? [{ label: "Trial ends", value: formatDisplayDatePlain(context.trialEndsAt) }]
        : undefined,
      infoBoxNote:
        "Your workspace data stays yours. Request an upgrade any time from Billing & Subscription when you need continued write access after the trial.",
      ctaLabel: "Go to your workspace",
    }
  );

  return {
    ...rendered,
    subject: "Welcome to Arrexia — your 14-day trial is active",
  };
}

export function renderTrialSevenDaysRemainingEmail(context: TrialLifecycleEmailContext): {
  html: string;
  text: string;
  subject: string;
} {
  const rendered = renderTrialLifecycleShell(
    context,
    [
      `You have about 7 days left in your Arrexia free trial for ${context.workspaceName}.`,
      "",
      "You still have full access to invoices, payment tracking, and collections reminders. If you have overdue invoices, this is a good time to review reminder rules and keep cash flow moving.",
    ].join("\n"),
    {
      summaryRows: context.trialEndsAt
        ? [{ label: "Trial ends", value: formatDisplayDatePlain(context.trialEndsAt) }]
        : undefined,
      ctaLabel: "Continue in workspace",
    }
  );

  return {
    ...rendered,
    subject: "7 days left in your Arrexia trial",
  };
}

export function renderTrialThreeDaysRemainingEmail(context: TrialLifecycleEmailContext): {
  html: string;
  text: string;
  subject: string;
} {
  const rendered = renderTrialLifecycleShell(
    context,
    [
      `Your Arrexia free trial for ${context.workspaceName} ends in about 3 days.`,
      "",
      "When the trial ends, your workspace data remains available to view. Protected write actions — such as creating or changing invoices, clients, and payments — will require a paid plan.",
      "",
      "Request an upgrade from Billing & Subscription to keep working without interruption.",
    ].join("\n"),
    {
      summaryRows: context.trialEndsAt
        ? [{ label: "Trial ends", value: formatDisplayDatePlain(context.trialEndsAt) }]
        : undefined,
      ctaLabel: "Review upgrade options",
      ctaUrl: context.billingUrl,
    }
  );

  return {
    ...rendered,
    subject: "Your Arrexia trial ends in 3 days",
  };
}

export function renderTrialOneDayRemainingEmail(context: TrialLifecycleEmailContext): {
  html: string;
  text: string;
  subject: string;
} {
  const endDate = context.trialEndsAt ? formatDisplayDatePlain(context.trialEndsAt) : "tomorrow";

  const rendered = renderTrialLifecycleShell(
    context,
    [
      `Your Arrexia free trial for ${context.workspaceName} ends tomorrow (${endDate}).`,
      "",
      "Your workspace data will remain available. After the trial, protected write actions will require a paid plan. Upgrading restores full write access.",
    ].join("\n"),
    {
      summaryRows: [{ label: "Trial ends", value: endDate }],
      infoBoxNote: "No data is deleted when the trial ends.",
      ctaLabel: "Request upgrade",
      ctaUrl: context.billingUrl,
    }
  );

  return {
    ...rendered,
    subject: "Your Arrexia trial ends tomorrow",
  };
}

export function renderTrialExpiredEmail(context: TrialLifecycleEmailContext): {
  html: string;
  text: string;
  subject: string;
} {
  const rendered = renderTrialLifecycleShell(
    context,
    [
      `Your Arrexia free trial for ${context.workspaceName} has ended.`,
      "",
      "Your workspace data remains available to view. Creating or changing protected collection data — including invoices, clients, payments, and automated reminders — now requires a paid plan.",
      "",
      "Request an upgrade to restore write access.",
    ].join("\n"),
    {
      infoBoxNote: "Your account and workspace remain active in read-only mode.",
      ctaLabel: "Request upgrade",
      ctaUrl: context.billingUrl,
    }
  );

  return {
    ...rendered,
    subject: "Your Arrexia trial has ended",
  };
}

export function renderTrialExpiredPlusThreeEmail(context: TrialLifecycleEmailContext): {
  html: string;
  text: string;
  subject: string;
} {
  const rendered = renderTrialLifecycleShell(
    context,
    [
      `Your Arrexia trial for ${context.workspaceName} ended a few days ago, and your workspace is still available.`,
      "",
      "If collections follow-up slipped while you evaluated Arrexia, your invoice and client history is still there. Upgrading restores write access so you can pick up where you left off.",
    ].join("\n"),
    {
      ctaLabel: "Return to workspace",
    }
  );

  return {
    ...rendered,
    subject: "Your Arrexia workspace is ready when you are",
  };
}

export function renderTrialExpiredPlusSevenEmail(context: TrialLifecycleEmailContext): {
  html: string;
  text: string;
  subject: string;
} {
  const rendered = renderTrialLifecycleShell(
    context,
    [
      `This is a final reminder that your Arrexia trial for ${context.workspaceName} has ended.`,
      "",
      "Your data is still available in the workspace. Request an upgrade whenever you're ready to restore write access and continue managing invoices and collections in Arrexia.",
    ].join("\n"),
    {
      ctaLabel: "View upgrade options",
      ctaUrl: context.billingUrl,
    }
  );

  return {
    ...rendered,
    subject: "Still interested in Arrexia?",
  };
}

export function renderTrialLifecycleEmail(
  eventKey:
    | "trial_started"
    | "trial_7_days_remaining"
    | "trial_3_days_remaining"
    | "trial_1_day_remaining"
    | "trial_expired"
    | "trial_expired_plus_3_days"
    | "trial_expired_plus_7_days",
  context: TrialLifecycleEmailContext
): { html: string; text: string; subject: string } {
  switch (eventKey) {
    case "trial_started":
      return renderTrialStartedEmail(context);
    case "trial_7_days_remaining":
      return renderTrialSevenDaysRemainingEmail(context);
    case "trial_3_days_remaining":
      return renderTrialThreeDaysRemainingEmail(context);
    case "trial_1_day_remaining":
      return renderTrialOneDayRemainingEmail(context);
    case "trial_expired":
      return renderTrialExpiredEmail(context);
    case "trial_expired_plus_3_days":
      return renderTrialExpiredPlusThreeEmail(context);
    case "trial_expired_plus_7_days":
      return renderTrialExpiredPlusSevenEmail(context);
  }
}

export type PaidSubscriptionActivatedEmailContext = {
  workspaceName: string;
  workspaceUrl: string;
  ownerDisplayName?: string | null;
  planName: string;
  billingIntervalLabel: string;
  priceLabel: string;
  renewalDate: string | null;
  planLimits: readonly string[];
};

function formatPaidActivationLimitsSection(planName: string, limits: readonly string[]): string {
  if (limits.length === 0) {
    return "";
  }
  return [
    "",
    `${planName} includes:`,
    ...limits.map((line) => `- ${line}`),
  ].join("\n");
}

export function renderPaidSubscriptionActivatedEmail(
  context: PaidSubscriptionActivatedEmailContext
): { html: string; text: string; subject: string } {
  const limitsSection = formatPaidActivationLimitsSection(context.planName, context.planLimits);
  const renewalValue = context.renewalDate
    ? formatDisplayDatePlain(context.renewalDate)
    : "—";

  const rendered = renderEmailShell({
    businessName: "Arrexia",
    logoUrl: ARREXIA_EMAIL_LOGO_URL,
    badge: "trial_lifecycle",
    greeting: renderTrialLifecycleGreeting(context.ownerDisplayName),
    mainMessage: [
      `Your Arrexia ${context.planName} subscription is active.`,
      "",
      "Your workspace is ready.",
      limitsSection,
    ]
      .filter(Boolean)
      .join("\n"),
    summaryRows: [
      { label: "Plan", value: context.planName },
      { label: "Billing", value: context.billingIntervalLabel },
      { label: "Price", value: context.priceLabel },
      { label: "Next renewal", value: renewalValue },
    ],
    ctaButton: {
      label: "Go to Arrexia",
      url: context.workspaceUrl,
    },
  });

  return {
    ...rendered,
    subject: `Your Arrexia ${context.planName} subscription is active`,
  };
}

export type PaidSubscriptionRenewedEmailContext = {
  workspaceName: string;
  workspaceUrl: string;
  ownerDisplayName?: string | null;
  planName: string;
  billingIntervalLabel: string;
  periodStartsAt: string | null;
  periodEndsAt: string | null;
  paidAmountLabel: string | null;
};

export function renderPaidSubscriptionRenewedEmail(context: PaidSubscriptionRenewedEmailContext): {
  html: string; text: string; subject: string;
} {
  const rendered = renderEmailShell({
    businessName: "Arrexia", logoUrl: ARREXIA_EMAIL_LOGO_URL, badge: "trial_lifecycle",
    greeting: renderTrialLifecycleGreeting(context.ownerDisplayName),
    mainMessage: `Your Arrexia ${context.planName} subscription for ${context.workspaceName} renewed successfully.\n\nThank you for your payment. The details below describe the paid renewal period.`,
    summaryRows: [
      { label: "Plan", value: context.planName },
      { label: "Billing", value: context.billingIntervalLabel },
      { label: "Period starts", value: context.periodStartsAt ? formatDisplayDatePlain(context.periodStartsAt) : null },
      { label: "Period ends", value: context.periodEndsAt ? formatDisplayDatePlain(context.periodEndsAt) : null },
      { label: "Amount paid", value: context.paidAmountLabel },
    ],
    ctaButton: { label: "Open workspace", url: context.workspaceUrl },
  });
  return { ...rendered, subject: `Your Arrexia ${context.planName} subscription renewed` };
}

export type AnnualRenewalReminderEmailContext = {
  workspaceName: string;
  workspaceUrl: string;
  billingUrl: string;
  ownerDisplayName?: string | null;
  planName: string;
  renewalDate: string;
};

export function renderAnnualRenewalReminderEmail(context: AnnualRenewalReminderEmailContext): {
  html: string; text: string; subject: string;
} {
  const rendered = renderEmailShell({
    businessName: "Arrexia", logoUrl: ARREXIA_EMAIL_LOGO_URL, badge: "trial_lifecycle",
    greeting: renderTrialLifecycleGreeting(context.ownerDisplayName),
    mainMessage: `The annual renewal date for your Arrexia ${context.planName} subscription for ${context.workspaceName} is approaching.\n\nReview your subscription and manage billing before the renewal date.`,
    summaryRows: [
      { label: "Plan", value: context.planName },
      { label: "Renewal date", value: formatDisplayDatePlain(context.renewalDate) },
    ],
    ctaButton: { label: "Manage billing", url: context.billingUrl },
  });
  return { ...rendered, subject: `Your Arrexia annual renewal is approaching` };
}

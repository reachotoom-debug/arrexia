import { z } from "zod";
import { COLLECTION_MESSAGE_ALREADY_PAID_DISCLAIMER } from "@/lib/collections/collectionMessageFormat";
import type { CollectionMessageTone } from "./types";

export const approvedFinalNoticeSchema = z.strictObject({
  requestedPaymentDate: z.iso.date().optional(),
  nextStep: z.literal("manual_follow_up").optional(),
  confirmed: z.literal(true),
}).refine(input => Boolean(input.requestedPaymentDate || input.nextStep));

export type ApprovedFinalNotice = z.infer<typeof approvedFinalNoticeSchema>;

export function canApproveFinalNotice(role: string | null): boolean {
  return role === "owner" || role === "admin";
}

export function checkFinalNoticeInputAccess(
  tone: CollectionMessageTone,
  approved: ApprovedFinalNotice | undefined,
  role: string | null,
) {
  if (!approved) return null;
  if (tone !== "final_notice") return "validation";
  return canApproveFinalNotice(role) ? null : "forbidden";
}

/** Both dates are validated YYYY-MM-DD workspace calendar dates. */
export function isRequestedPaymentDateCurrent(requestedDate: string, evaluationDate: string): boolean {
  return requestedDate >= evaluationDate;
}

const requestedDateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});
const requestedDateLabel = "Requested payment date:";
const manualFollowUp = "If the balance remains outstanding, we may contact you again about this invoice.";

export function hasReservedFinalNoticeLine(message: string): boolean {
  return message.split(/\r?\n/).some(line => {
    const text = line.trim().toLowerCase();
    return text.startsWith(requestedDateLabel.toLowerCase()) || text === manualFollowUp.toLowerCase();
  });
}

/** Add trusted plain-text lines to prose that passed the collection validator. */
export function addApprovedFinalNoticeLines(message: string, approved?: ApprovedFinalNotice): string {
  if (!approved) return message;
  const lines: string[] = [];
  if (approved.requestedPaymentDate) {
    const date = requestedDateFormat.format(new Date(`${approved.requestedPaymentDate}T00:00:00Z`));
    lines.push(`${requestedDateLabel} ${date}.`);
  }
  if (approved.nextStep === "manual_follow_up") lines.push(manualFollowUp);
  return message.replace(COLLECTION_MESSAGE_ALREADY_PAID_DISCLAIMER, disclaimer =>
    `${lines.join("\n")}\n\n${disclaimer}`
  );
}

export function createCollectionDraftRequestGuard() {
  let revision = 0;
  const capture = () => {
    const captured = revision;
    return () => captured === revision;
  };
  return {
    begin() {
      revision++;
      return capture();
    },
    capture,
    invalidate() { revision++; },
  };
}

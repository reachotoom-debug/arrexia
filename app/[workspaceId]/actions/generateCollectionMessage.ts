"use server";

import { z } from "zod";
import { requireWorkspace } from "@/lib/auth/server";
import { generateCollectionMessage } from "@/lib/ai/generateCollectionMessage";
import { loadAuthoritativeCollectionContext } from "@/lib/ai/loadAuthoritativeCollectionContext";
import { COLLECTION_MESSAGE_TONES, type GenerateCollectionMessageResult } from "@/lib/ai/types";
import {
  addApprovedFinalNoticeLines,
  approvedFinalNoticeSchema,
  canApproveFinalNotice,
  checkFinalNoticeInputAccess,
  isRequestedPaymentDateCurrent,
} from "@/lib/ai/finalNoticeInputs";
import { approvedDisputeSchema, assembleApprovedDispute } from "@/lib/ai/approvedDispute";
import { loadCustomerPaymentHistory } from "@/lib/dashboard/loadCustomerPaymentHistory";
import { COLLECTION_MESSAGE_MAX_LENGTH } from "@/lib/ai/validateCollectionMessageOutput";
import { supabaseServer } from "@/lib/supabase/server";
import {
  reserveAiGenerationSlot,
  releaseTrialUsageReservation,
  finalizeTrialUsageReservation,
  type TrialUsageReservation,
} from "@/lib/billing/entitlementGuard";
import { EntitlementError } from "@/lib/billing/entitlementErrors";
import { ensurePublicInvoiceUrl } from "@/lib/invoices/ensurePublicAccessToken";
import { collectionHoldMessage, collectionHoldUnavailableMessage, getCollectionHoldStatus } from "@/lib/collections/holdStatus";

const GenerateCollectionMessageInputSchema = z.object({
  workspaceId: z.string().uuid(),
  invoiceId: z.string().uuid(),
  tone: z.enum(COLLECTION_MESSAGE_TONES),
  approvedFinalNotice: approvedFinalNoticeSchema.optional(),
  approvedDispute: approvedDisputeSchema.optional(),
});

export type GenerateCollectionMessageActionInput = z.infer<
  typeof GenerateCollectionMessageInputSchema
>;

export async function generateCollectionMessageAction(
  input: GenerateCollectionMessageActionInput
) {
  const parsed = GenerateCollectionMessageInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false as const,
      code: "validation" as const,
      userMessage: "Arrexia AI couldn't generate a message right now. Please try again.",
    };
  }

  const { workspaceId, invoiceId, tone, approvedFinalNotice, approvedDispute } = parsed.data;

  const { membership } = await requireWorkspace(workspaceId);
  if (approvedDispute && !canApproveFinalNotice(membership.role)) {
    return {
      ok: false as const,
      code: "forbidden" as const,
      userMessage: "Only workspace owners and admins can approve dispute context.",
    };
  }
  const accessError = checkFinalNoticeInputAccess(tone, approvedFinalNotice, membership.role);
  if (accessError) {
    return {
      ok: false as const,
      code: accessError,
      userMessage: accessError === "forbidden"
        ? "Only workspace owners and admins can approve Final Notice inputs."
        : "Approved inputs are available only for Final Notice drafts.",
    };
  }

  const supabase = await supabaseServer();
  const holdStatus = await getCollectionHoldStatus(supabase, workspaceId, invoiceId);
  if (holdStatus !== "clear") {
    return {
      ok: false as const,
      code: "collection_hold" as const,
      userMessage: holdStatus === "held" ? collectionHoldMessage : collectionHoldUnavailableMessage,
    };
  }

  let aiReservation: TrialUsageReservation | null = null;
  try {
    aiReservation = await reserveAiGenerationSlot(workspaceId);
  } catch (error) {
    if (error instanceof EntitlementError) {
      return {
        ok: false as const,
        code: "entitlement" as const,
        userMessage: error.message,
      };
    }
    throw error;
  }

  const contextResult = await loadAuthoritativeCollectionContext({
    supabase,
    workspaceId,
    invoiceId,
  });

  if (!contextResult.ok) {
    if (aiReservation) {
      await releaseTrialUsageReservation(
        workspaceId,
        aiReservation.resource,
        aiReservation.reservationId,
        1
      );
    }
    if (contextResult.code === "paid" || contextResult.code === "ineligible") {
      return {
        ok: false as const,
        code: contextResult.code,
        userMessage: "This invoice no longer needs collection action.",
      };
    }

    return {
      ok: false as const,
      code: "not_found" as const,
      userMessage: "This invoice is no longer available.",
    };
  }

  const requestedPaymentDate = approvedFinalNotice?.requestedPaymentDate;
  if (requestedPaymentDate && !isRequestedPaymentDateCurrent(requestedPaymentDate, contextResult.evaluationDate)) {
    if (aiReservation) {
      await releaseTrialUsageReservation(workspaceId, aiReservation.resource, aiReservation.reservationId, 1);
    }
    return {
      ok: false as const,
      code: "validation" as const,
      userMessage: "Choose a requested payment date on or after today in the workspace calendar.",
    };
  }

  const paymentHistory = await loadCustomerPaymentHistory(supabase, {
    workspaceId,
    ...contextResult.customer,
    businessDate: contextResult.evaluationDate,
  });
  const publicInvoiceUrl = await ensurePublicInvoiceUrl({ workspaceId, invoiceId });
  const currentHold = await getCollectionHoldStatus(supabase, workspaceId, invoiceId);
  if (currentHold !== "clear") {
    if (aiReservation) {
      await releaseTrialUsageReservation(workspaceId, aiReservation.resource, aiReservation.reservationId, 1);
    }
    return {
      ok: false as const,
      code: "collection_hold" as const,
      userMessage: currentHold === "held" ? collectionHoldMessage : collectionHoldUnavailableMessage,
    };
  }

  const generated = await generateCollectionMessage({
    facts: contextResult.facts,
    tone,
    publicInvoiceUrl,
  });
  let result: GenerateCollectionMessageResult |
    { ok: false; code: "collection_hold"; userMessage: string } = generated;
  if (generated.ok) {
    const finalNotice = addApprovedFinalNoticeLines(generated.message, approvedFinalNotice);
    const message = assembleApprovedDispute(finalNotice, approvedDispute);
    if (!message || message.length > COLLECTION_MESSAGE_MAX_LENGTH) {
      result = { ok: false, code: "unsafe_output", userMessage: "The draft could not be assembled safely. Please regenerate." };
    } else {
      const finalHold = await getCollectionHoldStatus(supabase, workspaceId, invoiceId);
      if (finalHold !== "clear") {
        result = {
          ok: false,
          code: "collection_hold",
          userMessage: finalHold === "held" ? collectionHoldMessage : collectionHoldUnavailableMessage,
        };
      } else {
        result = { ok: true, message };
      }
    }
  }

  if (!result.ok && aiReservation) {
    await releaseTrialUsageReservation(
      workspaceId,
      aiReservation.resource,
      aiReservation.reservationId,
      1
    );
  }

  if (result.ok && aiReservation) {
    await finalizeTrialUsageReservation(workspaceId, aiReservation.reservationId);
  }

  return result.ok ? { ...result, paymentHistory } : result;
}

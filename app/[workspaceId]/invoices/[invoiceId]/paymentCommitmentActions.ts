"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth/server";
import { supabaseServer } from "@/lib/supabase/server";

const scope = z.tuple([z.uuid(), z.uuid(), z.number().int().min(0).max(2147483647)]);
const reason = z.string().trim().max(1000);
const terms = {
  date: z.iso.date(),
  amount: z.string().regex(/^\d{1,24}(?:\.\d{1,4})?$/),
  reason,
  confirmed: z.literal(true),
};
const mutation = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("record"), ...terms }),
  z.object({ operation: z.literal("amend"), ...terms, replaceTerms: z.literal(true) }),
  z.object({ operation: z.literal("cancel"), reason }),
  z.object({ operation: z.literal("attribute"), paymentId: z.uuid(), reason }),
]);

export async function savePaymentCommitment(
  workspaceId: string, invoiceId: string, sequence: number, _previous: string, form: FormData,
): Promise<string> {
  if (!scope.safeParse([workspaceId, invoiceId, sequence]).success) return "Invoice unavailable.";
  const result = mutation.safeParse({
    operation: form.get("operation"), date: form.get("date"), amount: form.get("amount"),
    reason: form.get("reason") ?? "", confirmed: form.get("confirmed") === "on",
    replaceTerms: form.get("replaceTerms") === "on", paymentId: form.get("paymentId"),
  });
  if (!result.success) return "Check the fields and required confirmations.";
  const { membership } = await requireWorkspace(workspaceId);
  if (membership.role !== "owner" && membership.role !== "admin") return "Commitment management requires an owner or admin.";
  const { operation, ...input } = result.data;
  try {
    const { error } = await (await supabaseServer()).rpc("manage_invoice_payment_commitment", {
      p_workspace_id: workspaceId, p_invoice_id: invoiceId, p_expected_sequence: sequence,
      p_operation: operation, p_input: input,
    });
    if (error?.code === "40001") return "The commitment changed. Refresh and try again.";
    if (error?.code === "22023") return error.message;
    if (error?.code === "22007" || error?.code === "22008") return "Enter a valid promised date.";
    if (error) return "Could not save the commitment.";
  } catch {
    return "Could not save the commitment.";
  }
  revalidatePath(`/${workspaceId}/invoices/${invoiceId}`);
  revalidatePath(`/${workspaceId}/actions`);
  return "Commitment updated.";
}

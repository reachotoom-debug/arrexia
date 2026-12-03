import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const amount = z.string().regex(/^\d{1,24}(?:\.\d{1,4})?$/);
const currency = z.string().regex(/^[A-Z]{3}$/);
const positiveSequence = z.number().int().positive();
const recorded = z.object({
  state: z.enum(["active", "partial", "past_date", "settled_unverified", "invoice_closed",
    "canceled", "fulfilled", "fulfilled_late", "needs_review"]),
  commitmentId: z.uuid(),
  sequence: positiveSequence,
  termsVersion: positiveSequence,
  date: z.iso.date(),
  amount,
  currency,
  attributed: amount.nullable(),
  fulfilledOn: z.iso.date().nullable(),
});
const summary = z.union([z.object({ state: z.literal("none") }), recorded]);
export type CommitmentSummary = z.infer<typeof summary> | { state: "unavailable" };

const event = z.object({
  sequence: positiveSequence,
  commitmentId: z.uuid(),
  termsVersion: positiveSequence,
  operation: z.enum(["record", "amend", "cancel", "attribute", "fulfill"]),
  actorId: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  date: z.iso.date(),
  amount,
  currency,
  reason: z.string().nullable(),
  paymentId: z.uuid().nullable(),
  paymentDate: z.iso.date().nullable(),
  attributed: amount.nullable(),
});
export type CommitmentHistory = { events: z.infer<typeof event>[]; next: number | null } | null;

export async function readCommitmentSummaries(client: SupabaseClient, workspaceId: string, invoiceIds: string[]) {
  const entries = new Map<string, CommitmentSummary>(invoiceIds.map(id => [id, { state: "unavailable" }]));
  if (entries.size === 0) return Object.fromEntries(entries);
  try {
    const { data, error } = await client.rpc("read_invoice_payment_commitments", {
      p_workspace_id: workspaceId, p_invoice_ids: [...entries.keys()],
    });
    if (!error && data && typeof data === "object") {
      for (const id of entries.keys()) {
        const result = summary.safeParse(data[id]);
        if (result.success) entries.set(id, result.data);
      }
    }
  } catch {
    // Missing or malformed evidence must remain unavailable.
  }
  return Object.fromEntries(entries);
}

export async function readCommitmentHistory(
  client: SupabaseClient, workspaceId: string, invoiceId: string, before: number | null,
): Promise<CommitmentHistory> {
  try {
    const { data, error } = await client.rpc("read_invoice_payment_commitment_history", {
      p_workspace_id: workspaceId, p_invoice_id: invoiceId, p_before: before,
    });
    const result = z.array(event).max(21).safeParse(data);
    if (error || !result.success) return null;
    const events = result.data.slice(0, 20);
    return { events, next: result.data.length === 21 ? events[19].sequence : null };
  } catch {
    return null;
  }
}

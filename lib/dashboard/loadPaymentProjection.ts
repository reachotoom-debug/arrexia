import type { SupabaseClient } from "@supabase/supabase-js";
import { getCollectionHoldStatus } from "@/lib/collections/holdStatus";
import { readCommitmentSummaries, type CommitmentSummary } from "@/lib/collections/paymentCommitments";
import { readAllPages } from "@/lib/db/readAllPages";
import { loadObservedPaymentRows } from "./observedPaymentLoader";
import {
  buildSettlementSamples, estimatePaymentDate, explicitCurrency, projectWeeklyReceipts,
  projectionEligible, selectProjectionInvoices, toMinorUnits, type PaymentEstimate,
  type ProjectionInvoice, type WeeklyProjection,
} from "./paymentProjection";

type ProjectionInvoiceRow = {
  id: string;
  workspace_id: string;
  client_id: string | null;
  currency: string | null;
  issue_date: string | null;
  due_date: string | null;
  total: number | string | null;
  outstanding: number | string | null;
  base_status: string | null;
  archived_at?: string | null;
  client_is_active?: boolean | null;
  client_archived_at?: string | null;
};

export function projectionInvoice(row: ProjectionInvoiceRow): ProjectionInvoice {
  return {
    id: row.id, workspaceId: row.workspace_id, clientId: row.client_id, currency: row.currency,
    issueDate: row.issue_date, dueDate: row.due_date, totalAmount: row.total, outstanding: row.outstanding,
    baseStatus: row.base_status, archivedAt: row.archived_at,
    clientIsActive: row.client_is_active, clientArchivedAt: row.client_archived_at,
  };
}

type PaymentRows = Awaited<ReturnType<typeof loadObservedPaymentRows>>;

export async function loadWeeklyPaymentProjection(
  supabase: SupabaseClient, workspaceId: string, currency: string, businessDate: string,
  invoices: ProjectionInvoice[], payments: PaymentRows,
): Promise<WeeklyProjection> {
  const unavailable = { state: "unavailable", reason: "incomplete" } as const;
  try {
    const selected = selectProjectionInvoices(invoices, workspaceId, currency);
    if (!selected) return unavailable;
    const commitments: Record<string, CommitmentSummary> = {};
    for (let start = 0; start < selected.length; start += 50) {
      const ids = selected.slice(start, start + 50).map(({ invoice }) => invoice.id);
      const rows = await readCommitmentSummaries(supabase, workspaceId, ids);
      if (ids.some(id => !rows[id] || rows[id].state === "unavailable")) return unavailable;
      Object.assign(commitments, rows);
    }
    const samples = buildSettlementSamples(invoices, payments, workspaceId, currency, businessDate);
    return await projectWeeklyReceipts({
      invoices, commitments, samples, businessDate, currency,
      readHold: id => getCollectionHoldStatus(supabase, workspaceId, id),
    });
  } catch {
    return unavailable;
  }
}

export async function loadInvoicePaymentEstimate(
  supabase: SupabaseClient, invoice: ProjectionInvoice, businessDate: string,
): Promise<PaymentEstimate | null> {
  const currency = explicitCurrency(invoice.currency);
  if (!currency || !projectionEligible(invoice) || (toMinorUnits(invoice.outstanding,currency) ?? 0) <= 0) return null;
  try {
    const { data } = await readAllPages<ProjectionInvoiceRow>((from, to) => supabase
      .from("invoices_view")
      .select("id, workspace_id, client_id, currency, issue_date, due_date, total, outstanding, base_status, archived_at")
      .eq("workspace_id", invoice.workspaceId).eq("client_id", invoice.clientId!)
      .eq("outstanding", 0).is("archived_at", null)
      .not("base_status", "in", '("draft","void")').order("id", { ascending: true }).range(from,to));
    const history = data.filter(row => explicitCurrency(row.currency) === currency);
    // Deliberately do not put a date filter on the payment query.
    const payments = await loadObservedPaymentRows(supabase, invoice.workspaceId, history.map(row => row.id));
    return estimatePaymentDate(invoice, buildSettlementSamples(
      history.map(projectionInvoice), payments, invoice.workspaceId, currency, businessDate,
    ), businessDate);
  } catch {
    return null;
  }
}

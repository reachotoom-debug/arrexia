import { getPaymentObservationWindow } from "@/app/[workspaceId]/dashboard/_utils/dashboardOverviewMetrics";
import type { supabaseServer } from "@/lib/supabase/server";
import { projectionInvoice } from "./loadPaymentProjection";
import { loadObservedPaymentRows } from "./observedPaymentLoader";
import { explicitCurrency, getQualifyingSettlementObservations } from "./paymentProjection";

// At most 24 queries and 2,000 returned rows across invoice pages and all
// payment batches per draft. A full page at either limit cannot prove completeness.
const HISTORY_LIMITS = { requests: 24, rows: 2000, pageSize: 100 };

export type CustomerPaymentHistory =
  | { state: "unavailable" }
  | { state: "empty"; start: string; end: string }
  | {
      state: "ready"; start: string; end: string; currency: string; count: number;
      medianDaysToPay: number; latestFullPaymentDate: string;
    };

export function createHistoryPageReader(limits = HISTORY_LIMITS) {
  let requests = 0;
  let rows = 0;
  return async function readHistoryPages<T>(buildPage: (from: number, to: number) =>
    PromiseLike<{ data: T[] | null; error: unknown }>) {
    const data: T[] = [];
    for (;;) {
      const size = Math.min(limits.pageSize, limits.rows - rows);
      if (size <= 0 || requests >= limits.requests) throw new Error("Payment history budget exhausted");
      requests++;
      const page = await buildPage(data.length, data.length + size - 1);
      if (page.error || !page.data || page.data.length > size) throw new Error("Incomplete payment history");
      rows += page.data.length;
      data.push(...page.data);
      if (page.data.length < size) return { data, error: null };
    }
  };
}

export async function loadCustomerPaymentHistory(
  supabase: Awaited<ReturnType<typeof supabaseServer>>,
  scope: { workspaceId: string; clientId: string | null; currency: string | null; businessDate: string },
): Promise<CustomerPaymentHistory> {
  const { workspaceId, clientId, businessDate } = scope;
  const currency = explicitCurrency(scope.currency);
  const { windowStart: start, windowEnd: end } = getPaymentObservationWindow(businessDate);
  if (!clientId || !currency || !start) return { state: "unavailable" };

  try {
    const read = createHistoryPageReader();
    const { data } = await read<Parameters<typeof projectionInvoice>[0]>((from, to) => supabase
      .from("invoices_view")
      .select("id, workspace_id, client_id, currency, issue_date, due_date, total, outstanding, base_status, archived_at")
      .eq("workspace_id", workspaceId).eq("client_id", clientId).ilike("currency", currency)
      .eq("outstanding", 0).is("archived_at", null)
      .not("base_status", "in", '("draft","void","canceled","cancelled")')
      .lte("issue_date", end).order("id", { ascending: true }).range(from, to));
    const invoices = data.filter(row => row.workspace_id === workspaceId &&
      row.client_id === clientId && explicitCurrency(row.currency) === currency);
    const ids = invoices.map(invoice => invoice.id);
    if (new Set(ids).size !== ids.length) return { state: "unavailable" };
    // Reconstruct from all recorded installments before applying the date window.
    const payments = await loadObservedPaymentRows(supabase, workspaceId, ids, read);
    const observations = getQualifyingSettlementObservations(
      invoices.map(projectionInvoice), payments, workspaceId, currency, end, start,
    );
    const count = observations.length;
    if (!count) return { state: "empty", start, end };

    const days = observations.map(row => row.daysToPay).sort((a, b) => a - b);
    const middle = Math.floor(count / 2);
    return {
      state: "ready", start, end, currency, count,
      medianDaysToPay: count % 2 ? days[middle] : (days[middle - 1] + days[middle]) / 2,
      latestFullPaymentDate: observations.map(row => row.paymentDate).sort().at(-1)!,
    };
  } catch {
    return { state: "unavailable" };
  }
}

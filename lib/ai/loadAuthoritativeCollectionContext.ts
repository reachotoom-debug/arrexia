import "server-only";

import { loadCustomerFacingBusinessName } from "@/lib/branding/loadCustomerFacingBusinessName";
import { formatDateOnlyField } from "@/lib/datetime/formatDateTime";
import { resolveWorkspaceEvaluationDate } from "@/lib/datetime/workspaceCalendar";
import { isInvoiceFullyPaid } from "@/lib/invoices/invoiceFinancialState";
import { isOperationalReceivableInvoice } from "@/lib/receivables/operationalEligibility";
import { loadWorkspaceTimeZone } from "@/lib/settings/loadSettings";
import type { supabaseServer } from "@/lib/supabase/server";
import { buildCollectionMessageFacts } from "./buildCollectionMessageFacts";
import type { CollectionMessageFacts } from "./types";

type SupabaseClient = Awaited<ReturnType<typeof supabaseServer>>;

export type LoadAuthoritativeCollectionContextResult =
  | { ok: true; facts: CollectionMessageFacts; evaluationDate: string; customer: { clientId: string | null; currency: string | null } }
  | {
      ok: false;
      code: "not_found" | "forbidden" | "ineligible" | "paid";
    };

export async function loadAuthoritativeCollectionContext(params: {
  supabase: SupabaseClient;
  workspaceId: string;
  invoiceId: string;
}): Promise<LoadAuthoritativeCollectionContextResult> {
  const { supabase, workspaceId, invoiceId } = params;

  const { data: invoice, error } = await supabase
    .from("invoices_view")
    .select(
      `
        id,
        workspace_id,
        client_id,
        client_name,
        invoice_number,
        outstanding,
        paid,
        total,
        currency,
        due_date,
        overdue_days,
        is_overdue,
        display_status,
        base_status,
        archived_at,
        client_is_active,
        client_archived_at
      `
    )
    .eq("id", invoiceId)
    .maybeSingle();

  if (error) {
    console.error("[loadAuthoritativeCollectionContext] invoice load error", error);
    return { ok: false, code: "not_found" };
  }

  if (!invoice?.id || invoice.workspace_id !== workspaceId) {
    return { ok: false, code: "not_found" };
  }

  if (isInvoiceFullyPaid(invoice.outstanding)) {
    return { ok: false, code: "paid" };
  }

  if (
    !isOperationalReceivableInvoice({
      archivedAt: invoice.archived_at,
      baseStatus: invoice.base_status,
      outstanding: invoice.outstanding,
      clientIsActive: invoice.client_is_active,
      clientArchivedAt: invoice.client_archived_at,
    })
  ) {
    return { ok: false, code: "ineligible" };
  }

  const businessName = await loadCustomerFacingBusinessName(supabase, workspaceId);
  const workspaceTimeZone = await loadWorkspaceTimeZone(workspaceId);
  const evaluationDate = resolveWorkspaceEvaluationDate(new Date(), workspaceTimeZone);
  const facts = buildCollectionMessageFacts({ invoice, businessName, evaluationDate });

  if (facts.partiallyPaid) {
    const { data: payment, error: paymentError } = await supabase
      .from("payments")
      .select("payment_date")
      .eq("workspace_id", workspaceId)
      .eq("invoice_id", invoice.id)
      .is("archived_at", null)
      .in("status", ["completed", "paid"])
      .or("net_amount.gt.0,and(net_amount.is.null,amount.gt.0)")
      .lte("payment_date", evaluationDate)
      .order("payment_date", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!paymentError && payment?.payment_date) {
      facts.latestPaymentDateFormatted = formatDateOnlyField(payment.payment_date);
    }
  }

  return { ok: true, facts, evaluationDate, customer: { clientId: invoice.client_id, currency: invoice.currency } };
}

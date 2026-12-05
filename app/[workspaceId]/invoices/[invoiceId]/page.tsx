import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { requireWorkspace } from "@/lib/auth/server";
import { createRoutePerf, perfTime } from "@/lib/perf/server";
import { isSandboxSenderActive, getResendTestRecipientEmail } from "@/lib/email/sendEmail";
import { formatCurrency } from "@/lib/format/currency";
import { formatPaymentTermsLabel } from "@/lib/invoices/paymentTerms";
import { SendInvoiceButton } from "./_components/SendInvoiceButton";
import { PrivateCollectionPanel } from "./_components/PrivateCollectionPanel";
import { PaymentCommitmentPanel } from "./_components/PaymentCommitmentPanel";
import { EstimatedPaymentDate } from "@/components/collections/PaymentProjectionDisplays";
import { loadInvoicePaymentEstimate } from "@/lib/dashboard/loadPaymentProjection";
import { readCommitmentHistory, readCommitmentSummaries } from "@/lib/collections/paymentCommitments";
import { getCollectionHoldStatus } from "@/lib/collections/holdStatus";
import { DownloadInvoicePdfButton } from "./_components/DownloadInvoicePdfButton";
import { ArchivedBanner } from "@/components/ui/archived-banner";
import { InvoiceArchiveButton } from "./_components/InvoiceArchiveButton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatClientContactForDisplay, getClientPhone, getClientWhatsApp } from "@/lib/clients/clientContact";
import { buildInvoiceBranding } from "../_utils/branding";
import { getInvoiceSenderDisplay } from "../_utils/invoiceSenderDisplay";
import { coerceMoney } from "../_utils/invoiceMoney";
import { resolvePaymentInstructionLines, getInvoiceDueStatus, shouldShowDueTiming } from "@/lib/invoices/invoiceDisplay";
import { prettyLabel } from "@/lib/formatters/prettyLabel";
import { unstable_noStore as noStore } from "next/cache";
import {
  formatDateOnlyField,
  formatWorkspaceDisplayDateTime,
} from "@/lib/datetime/formatDateTime";
import { getWorkspaceCalendarDateNow } from "@/lib/datetime/workspaceCalendar";
import { resolveWorkspaceBusinessDate } from "@/lib/invoices/workspaceInvoiceAging";
import { formatPaymentBusinessDate } from "@/lib/payments/paymentBusinessDate";
import { canShowRecordPaymentCta } from "@/lib/invoices/invoiceFinancialState";
import { buildInvoicePdfApiPath } from "@/lib/invoices/invoice-pdf-route";

interface InvoicePageProps {
  params: Promise<{ workspaceId: string; invoiceId: string }>;
  searchParams?: Promise<{ commitmentBefore?: string | string[] }>;
}

// Helper to detect if a string is a UUID
const isUuid = (value: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export default async function InvoicePage({ params, searchParams }: InvoicePageProps) {
  noStore();
  const perf = createRoutePerf("invoice-detail");
  const { workspaceId, invoiceId } = await params;
  const { membership } = await perf.time("requireWorkspace", () => requireWorkspace(workspaceId));
  const sandboxMode = isSandboxSenderActive();
  const sandboxTestRecipientEmail = getResendTestRecipientEmail();
  const supabase = await supabaseServer();

  // 1) Load invoice (by id or invoice_number), including archived
  const invoiceSelect = `
    id,
    workspace_id,
    client_id,
    invoice_number,
    status,
    issue_date,
    due_date,
    currency,
    amount,
    subtotal,
    discount_percent,
    discount_amount,
    tax_percent,
    tax_amount,
    payment_terms,
    payment_terms_days,
    po_number,
    notes,
    created_at,
    updated_at,
    archived_at
  `;

  let invoiceQuery = supabase
    .from("invoices")
    .select(invoiceSelect)
    .eq("workspace_id", workspaceId);

  if (isUuid(invoiceId)) {
    invoiceQuery = invoiceQuery.eq("id", invoiceId);
  } else {
    invoiceQuery = invoiceQuery.eq("invoice_number", invoiceId);
  }

  const { data: invoice, error: invoiceError } = await perfTime(
    "invoice-detail",
    "baseInvoice",
    async () => invoiceQuery.maybeSingle(),
    (result) => `found=${result.data ? 1 : 0}`
  );

  if (invoiceError) {
    if (process.env.NODE_ENV === "development") {
      console.error("[InvoicePage] failed to load invoice:", invoiceError.message);
    }
    throw new Error(`Failed to load invoice: ${invoiceError.message}`);
  }

  if (!invoice) {
    notFound();
  }

  const isArchived = invoice.archived_at !== null;
  /** Temporarily hidden — clone query/route handling left intact. */
  const showCloneInvoiceAction = false;

  // 2) Load client and settings in parallel
  const [clientRes, settingsRes] = await Promise.all([
    perfTime("invoice-detail", "client", async () =>
      invoice.client_id
        ? supabase
            .from("clients")
            .select(
              "id, workspace_id, name, email, company, country, country_code, whatsapp_phone, whatsapp, payment_terms, is_active, archived_at"
            )
            .eq("workspace_id", workspaceId)
            .eq("id", invoice.client_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null })
    ),
    perfTime("invoice-detail", "settings", async () =>
      supabase
        .from("settings")
        .select("*")
        .eq("workspace_id", workspaceId)
        .maybeSingle()
    ),
  ]);

  const client = clientRes.data;
  const settings = settingsRes.data;
  const workspaceTimeZone = settings?.timezone ?? null;

  // Build branding from settings (single source of truth for invoice display)
  const branding = buildInvoiceBranding(settings);
  const sender = getInvoiceSenderDisplay(settings);

  // 3) Load items, payments, delivery logs, invoices_view in parallel
  const [itemsRes, paymentsRes, deliveryLogsRes, invoiceViewRes] =
    await Promise.all([
      perfTime("invoice-detail", "items", async () =>
        supabase
          .from("invoice_items")
          .select("id, name, description, quantity, unit_price, position")
          .eq("invoice_id", invoice.id)
          .order("position", { ascending: true })
      ),
      perfTime("invoice-detail", "payments", async () =>
        supabase
          .from("payments")
          .select(
            "id, payment_date, amount, net_amount, currency, method, status, transaction_id, notes, payment_provider, created_at, archived_at"
          )
          .eq("invoice_id", invoice.id)
          .is("archived_at", null)
          .order("payment_date", { ascending: false })
      ),
      perfTime("invoice-detail", "deliveryLogs", async () =>
        supabase
          .from("invoice_delivery_logs")
          .select(
            "id, workspace_id, invoice_id, recipient_email, status, error_message, delivery_method, created_at"
          )
          .eq("invoice_id", invoice.id)
          .eq("workspace_id", workspaceId)
          .order("created_at", { ascending: false })
      ),
      perfTime("invoice-detail", "invoicesView", async () =>
        supabase
          .from("invoices_view")
          .select("paid, outstanding, client_name, base_status, display_status, is_overdue, overdue_days")
          .eq("id", invoice.id)
          .maybeSingle()
      ),
    ]);

  const items = itemsRes.data ?? [];
  const payments = paymentsRes.data ?? [];
  const deliveryLogs = deliveryLogsRes.data ?? [];
  const invoiceView = invoiceViewRes.data;

  const lineItems = items;
  const paymentList = payments;
  const deliveryHistory = deliveryLogs;

  // ---------- BILL TO (final logic) ----------
  const billToName =
    invoiceView?.client_name ??
    client?.name ??
    "Client";

  const billToEmail = client?.email ?? null;
  const billToCompany = client?.company ?? null;
  const billToCountry = client?.country ?? null;
  const billToPhone = formatClientContactForDisplay(getClientPhone(client), client?.country);
  const billToWhatsApp = formatClientContactForDisplay(getClientWhatsApp(client), client?.country);

  // Use invoice.currency with settings fallback for all monetary displays
  const currency = invoice.currency || settings?.default_currency || "USD";

  // Monetary values (use DB as source of truth)
  const subtotal = coerceMoney(invoice.subtotal);
  const discount = coerceMoney(invoice.discount_amount);
  const tax = coerceMoney(invoice.tax_amount);
  const total = coerceMoney(invoice.amount);

  const paid = coerceMoney(invoiceView?.paid);
  const outstanding = coerceMoney(invoiceView?.outstanding);

  const paidFromPayments = paymentList
    .filter(
      (p) =>
        p.status === "completed" ||
        p.status === "paid" ||
        !p.status
    )
    .reduce((sum, p) => sum + coerceMoney(p.amount), 0);

  const displayPaid = invoiceView != null ? paid : paidFromPayments;
  const displayOutstanding =
    invoiceView != null ? outstanding : Math.max(total - paidFromPayments, 0);

  const discountPercent = coerceMoney(invoice.discount_percent);
  const taxPercent = coerceMoney(invoice.tax_percent);

  const moneyOpts = {
    currency: invoice.currency,
    fallbackCurrency: settings?.default_currency,
  } as const;

  // Use invoices_view display status as source of truth for status/overdue logic.
  const paymentStatus = invoiceView?.display_status || invoice.status || "sent";

  const hasStructuredPaymentDetails = [
    branding.paymentDetails.bankName,
    branding.paymentDetails.bankAccountName,
    branding.paymentDetails.bankAccountNumber,
    branding.paymentDetails.bankSwift,
    branding.paymentDetails.bankIban,
    branding.paymentDetails.paypalHandle,
    branding.paymentDetails.stripeDescriptor,
  ].some((v) => !!v?.trim());

  const paymentInstructionLines = resolvePaymentInstructionLines(
    branding.paymentDetails.otherInstructions,
    hasStructuredPaymentDetails
  );

  const workspaceToday =
    getWorkspaceCalendarDateNow(workspaceTimeZone) ??
    resolveWorkspaceBusinessDate(new Date(), workspaceTimeZone);

  const dueTiming =
    invoice.due_date && shouldShowDueTiming(paymentStatus)
      ? getInvoiceDueStatus(invoice.due_date, workspaceToday)
      : null;

  const showRecordPayment = canShowRecordPaymentCta({
    isArchived,
    baseStatus: invoice.status,
    outstanding: displayOutstanding,
    clientIsActive: client?.is_active === true,
    clientArchived: Boolean(client?.archived_at),
  });

  const recordPaymentHref = invoice.client_id
    ? `/${workspaceId}/payments/new?clientId=${encodeURIComponent(invoice.client_id)}&invoiceId=${encodeURIComponent(invoice.id)}&returnTo=${encodeURIComponent(`/${workspaceId}/invoices/${invoice.id}`)}`
    : null;

  const formatInvoiceDate = (value: string | null | undefined) => {
    if (!value) return "—";
    return formatDateOnlyField(value);
  };

  const formatPaymentHistoryDate = (payment: {
    payment_date: string | null;
    created_at: string;
  }) =>
    formatPaymentBusinessDate({
      paymentDate: payment.payment_date,
      createdAt: payment.created_at,
      workspaceTimeZone,
    });

  const formatDateTime = (value: string | null | undefined) =>
    formatWorkspaceDisplayDateTime(value, workspaceTimeZone);

  // Timeline events
  const timelineEvents = [
    {
      event: "Invoice recorded",
      date: invoice.created_at,
      description: "Invoice record added to Arrexia",
    },
    ...(invoice.updated_at && invoice.updated_at !== invoice.created_at
      ? [
          {
            event: "Invoice updated",
            date: invoice.updated_at,
            description: "Invoice details were modified",
          },
        ]
      : []),
    ...deliveryHistory.filter((log) => log.status === "sent").map((log) => ({
      event: "Invoice delivery logged",
      date: log.created_at,
      description: "Arrexia recorded a successful invoice send",
    })),
    ...paymentList.map((payment) => ({
      event: "Payment recorded",
      date: payment.created_at,
      description: `Payment of ${formatCurrency(
        coerceMoney(payment.amount),
        moneyOpts
      )} recorded`,
    })),
  ]
    .filter((event) => event.date)
    .sort((a, b) => {
      const dateA = eventDateToMillis(a.date);
      const dateB = eventDateToMillis(b.date);
      return dateB - dateA;
    });

  function eventDateToMillis(value: string | null | undefined): number {
    if (!value) return 0;
    try {
      return new Date(value).getTime();
    } catch {
      return 0;
    }
  }

  perf.finish({
    items: lineItems.length,
    payments: paymentList.length,
  });

  const canManageCollection = membership.role === "owner" || membership.role === "admin";
  const cursor = (await searchParams)?.commitmentBefore;
  const before = typeof cursor === "string" && /^[1-9]\d{0,9}$/.test(cursor) && Number(cursor) <= 2147483647
    ? Number(cursor) : null;
  const holdRead = getCollectionHoldStatus(supabase, workspaceId, invoice.id);
  const [collectionHold, privateCollection, commitments, commitmentHistory, paymentEstimate] = await Promise.all([
    holdRead,
    canManageCollection
      ? supabase.rpc("manage_invoice_collection", {
          p_workspace_id: workspaceId,
          p_invoice_id: invoice.id,
          p_operation: "read",
        })
      : null,
    readCommitmentSummaries(supabase, workspaceId, [invoice.id]),
    canManageCollection ? readCommitmentHistory(supabase, workspaceId, invoice.id, before) : null,
    holdRead.then(hold => hold === "clear" && invoiceView ? loadInvoicePaymentEstimate(supabase, {
      id: invoice.id, workspaceId, clientId: invoice.client_id, currency: invoice.currency,
      issueDate: invoice.issue_date, dueDate: invoice.due_date, totalAmount: invoice.amount,
      outstanding: invoiceView.outstanding, baseStatus: invoiceView.base_status,
      archivedAt: invoice.archived_at, clientIsActive: client?.is_active, clientArchivedAt: client?.archived_at,
    }, workspaceToday) : null),
  ]);
  const commitmentCurrency = invoice.currency?.trim().toUpperCase() ?? "";
  const commitmentPaymentOptions = canManageCollection ? paymentList.flatMap(payment => {
    const amount = payment.net_amount ?? payment.amount;
    if (!payment.payment_date || !payment.created_at || Number(amount) <= 0 ||
      payment.currency?.trim().toUpperCase() !== commitmentCurrency ||
      !["completed", "paid", ""].includes(payment.status?.trim().toLowerCase() ?? "")) return [];
    return [{ id: payment.id, date: payment.payment_date, amount: String(amount) }];
  }) : [];
  const canSetCommitmentTerms = !isArchived && /^[A-Z]{3}$/.test(commitmentCurrency)
    && !!invoiceView?.base_status && !["draft", "void"].includes(invoiceView.base_status) && outstanding > 0;

  return (
    <div className="mx-auto w-full max-w-5xl min-w-0 space-y-6">
      {/* Archived Banner */}
      {isArchived && <ArchivedBanner entityType="invoice" />}
      {/* Header with Logo */}
      {branding.logoUrl && (
        <div className="flex justify-start">
          <img
            src={branding.logoUrl}
            alt={sender.name}
            className="h-12 w-auto object-contain"
          />
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-slate-400">
            Invoice
          </p>
          <h1 className="wrap-anywhere text-2xl font-semibold text-slate-900">
            {invoice.invoice_number}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <StatusBadge type="invoice" status={paymentStatus || invoice.status || "sent"} />
            {collectionHold === "held" && (
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                Collection on hold
              </span>
            )}
          </div>
        </div>

        <div>
          <div className="flex flex-wrap gap-2">
            {!isArchived && (
              <>
                <Link
                  href={`/${workspaceId}/invoices/${invoice.id}/edit`}
                  className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Edit Invoice
                </Link>
                {showRecordPayment && recordPaymentHref ? (
                  <Link
                    href={recordPaymentHref}
                    className="inline-flex items-center rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white shadow-sm hover:bg-blue-700"
                  >
                    Record Payment
                  </Link>
                ) : null}
                {showCloneInvoiceAction ? (
                  <Link
                    href={`/${workspaceId}/invoices/new?clone=${invoice.id}`}
                    className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Clone Invoice
                  </Link>
                ) : null}
                <SendInvoiceButton
                  workspaceId={workspaceId}
                  invoiceId={invoice.id}
                  clientEmail={billToEmail ?? undefined}
                  invoiceNumber={invoice.invoice_number}
                  sandboxMode={sandboxMode}
                  sandboxTestRecipientEmail={sandboxTestRecipientEmail}
                />
                <InvoiceArchiveButton
                  workspaceId={workspaceId}
                  invoiceId={invoice.id}
                  isArchived={false}
                />
              </>
            )}
            {isArchived && (
              <InvoiceArchiveButton
                workspaceId={workspaceId}
                invoiceId={invoice.id}
                isArchived={true}
              />
            )}
            <DownloadInvoicePdfButton
              pdfHref={buildInvoicePdfApiPath(workspaceId, invoice.id)}
              fileName={`invoice-${invoice.invoice_number}.pdf`}
              className="inline-flex items-center rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white shadow-sm hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>
          {!isArchived && collectionHold === "held" && (
            <p className="mt-2 text-xs text-amber-800">
              Send Invoice is still available during a collection hold.
            </p>
          )}
        </div>
      </div>

      {/* From / Bill To */}
      <div className="grid gap-4 md:grid-cols-2">
        {/* From */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700 mb-2">From</h2>
          <p className="text-sm font-medium text-slate-900 mb-2">{sender.name}</p>
          <div className="space-y-0.5">
            {sender.email && (
              <p className="text-sm text-slate-500">{sender.email}</p>
            )}
            {sender.phone && (
              <p className="text-sm text-slate-500">{sender.phone}</p>
            )}
            {sender.website && (
              <p className="text-sm text-slate-500">{sender.website}</p>
            )}
            {sender.taxId && (
              <p className="text-sm text-slate-500">Tax ID: {sender.taxId}</p>
            )}
          </div>
          {(sender.addressLines.length > 0 || sender.location) && (
            <div className="mt-3 border-t border-slate-100 pt-3 space-y-0.5">
              {sender.addressLines.map((line, i) => (
                <p key={`addr-${i}`} className="text-sm text-slate-500">
                  {line}
                </p>
              ))}
              {sender.location && (
                <p className="text-sm text-slate-500">{sender.location}</p>
              )}
            </div>
          )}
        </div>

        {/* Bill To – read-only */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700 mb-2">Bill To</h2>
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-slate-900">{billToName}</p>
            {billToCompany && (
              <p className="text-sm text-slate-700">{billToCompany}</p>
            )}
          </div>
          <div className="mt-1 space-y-0.5">
            {billToEmail && (
              <p className="text-sm text-slate-500">{billToEmail}</p>
            )}
            {billToPhone && (
              <p className="text-sm text-slate-500">Phone: {billToPhone}</p>
            )}
            {billToWhatsApp && (
              <p className="text-sm text-slate-500">WhatsApp: {billToWhatsApp}</p>
            )}
            {billToCountry && (
              <p className="text-sm text-slate-500">{billToCountry}</p>
            )}
          </div>
        </div>
      </div>

      {/* Invoice Details & Summary */}
      <div className="grid gap-4 md:grid-cols-2">
        {/* Invoice Details */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700 mb-2">
            Invoice Details
          </h2>
          <dl className="space-y-1 text-sm text-slate-700">
            <div className="flex justify-between">
              <dt className="text-slate-500">Issue Date</dt>
              <dd>{formatInvoiceDate(invoice.issue_date)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Contractual due date</dt>
              <dd>{formatInvoiceDate(invoice.due_date)}</dd>
            </div>
            <EstimatedPaymentDate estimate={paymentEstimate} />
            <div className="flex justify-between items-center">
              <dt className="text-slate-500">Status</dt>
              <dd>
                <StatusBadge type="invoice" status={paymentStatus || invoice.status || "sent"} />
              </dd>
            </div>
            {dueTiming && (
              <div className="flex justify-between">
                <dt className="text-slate-500">Due</dt>
                <dd
                  className={
                    dueTiming.bold ? "font-medium text-red-600" : "text-slate-700"
                  }
                >
                  {dueTiming.line}
                </dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-slate-500">Payment Terms</dt>
              <dd>
                {formatPaymentTermsLabel(invoice.payment_terms, invoice.payment_terms_days)}
              </dd>
            </div>
            {invoice.po_number && (
              <div className="flex justify-between">
                <dt className="text-slate-500">PO Number</dt>
                <dd>{invoice.po_number}</dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-slate-500">Currency</dt>
              <dd>{currency}</dd>
            </div>
          </dl>
        </div>

        {/* Summary */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700 mb-2">
            Summary
          </h2>
          <dl className="space-y-1 text-sm text-slate-700">
            <div className="flex justify-between">
              <dt className="text-slate-500">Subtotal</dt>
              <dd>{formatCurrency(subtotal, moneyOpts)}</dd>
            </div>
            {discountPercent > 0 && (
              <div className="flex justify-between">
                <dt className="text-slate-500">
                  Discount ({discountPercent}%)
                </dt>
                <dd>-{formatCurrency(discount, moneyOpts)}</dd>
              </div>
            )}
            {taxPercent > 0 && (
              <div className="flex justify-between">
                <dt className="text-slate-500">Tax ({taxPercent}%)</dt>
                <dd>{formatCurrency(tax, moneyOpts)}</dd>
              </div>
            )}
            <div className="mt-2 border-t border-slate-200 pt-2 flex justify-between">
              <dt className="text-slate-700 font-medium">Total</dt>
              <dd className="text-slate-900 font-semibold">
                {formatCurrency(total, moneyOpts)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Amount Paid</dt>
              <dd className="text-emerald-600">
                {formatCurrency(displayPaid, moneyOpts)}
              </dd>
            </div>
            <div className="mt-2 border-t border-slate-200 pt-2 flex justify-between">
              <dt className="text-slate-700 font-medium">Outstanding</dt>
              <dd
                className={`font-semibold ${
                  displayOutstanding > 0
                    ? "text-red-600"
                    : displayOutstanding < 0
                    ? "text-emerald-600"
                    : "text-slate-900"
                }`}
              >
                {formatCurrency(Math.abs(displayOutstanding), moneyOpts)}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {/* Line items */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700 mb-3">
          Line Items
        </h2>
        <div tabIndex={0} role="region" aria-label="Line items" className="overflow-x-auto">
          <table className="min-w-full table-auto text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="px-3 py-2 text-left">Item</th>
                <th className="px-3 py-2 text-left">Description</th>
                <th className="px-3 py-2 text-right">Qty</th>
                <th className="px-3 py-2 text-right">Unit Price</th>
                <th className="px-3 py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {lineItems.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-3 py-4 text-center text-sm text-slate-500"
                  >
                    No items on this invoice.
                  </td>
                </tr>
              )}

              {lineItems.map((item) => {
                const qty = coerceMoney(item.quantity);
                const unitPrice = coerceMoney(item.unit_price);
                const amount = qty * unitPrice;
                return (
                  <tr
                    key={item.id}
                    className="border-b border-slate-100 hover:bg-slate-50"
                  >
                    <td className="px-3 py-2 font-medium text-slate-900">
                      {item.name}
                    </td>
                    <td className="px-3 py-2 text-slate-500">
                      {item.description || "—"}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {qty}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatCurrency(unitPrice, moneyOpts)}
                    </td>
                    <td className="px-3 py-2 text-right font-medium">
                      {formatCurrency(amount, moneyOpts)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payment History */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700 mb-3">
          Payment History
        </h2>
        {paymentList.length === 0 ? (
          <div className="text-center py-6 text-sm text-slate-500">
            <p>No payments recorded for this invoice yet.</p>
          </div>
        ) : (
          <div tabIndex={0} role="region" aria-label="Payment history" className="overflow-x-auto">
            <table className="min-w-full table-auto text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="px-3 py-2 text-left">Date</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2 text-left">Method</th>
                  <th className="px-3 py-2 text-left">Transaction ID</th>
                  <th className="px-3 py-2 text-left">Notes</th>
                </tr>
              </thead>
              <tbody>
                {paymentList.map((payment) => (
                  <tr
                    key={payment.id}
                    className="border-b border-slate-100 hover:bg-slate-50"
                  >
                    <td className="px-3 py-2 text-slate-700">
                      {formatPaymentHistoryDate(payment)}
                    </td>
                    <td className="px-3 py-2 text-right font-medium text-slate-900">
                      {formatCurrency(coerceMoney(payment.amount), moneyOpts)}
                    </td>
                    <td className="px-3 py-2 text-slate-700">
                      {prettyLabel(payment.method)}
                    </td>
                    <td className="px-3 py-2 text-slate-500 font-mono text-xs">
                      {payment.transaction_id || "—"}
                    </td>
                    <td className="px-3 py-2 text-slate-500">
                      {payment.notes || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Notes */}
      {invoice.notes && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700 mb-1">
            Notes
          </h2>
          <p className="text-sm text-slate-700 whitespace-pre-line">
            {invoice.notes}
          </p>
        </div>
      )}

      {/* Delivery History */}
      {deliveryHistory.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700 mb-3">
            Delivery History
          </h2>
          <div tabIndex={0} role="region" aria-label="Delivery history" className="overflow-x-auto">
            <table className="min-w-full table-auto text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="px-3 py-2 text-left">Sent At</th>
                  <th className="px-3 py-2 text-left">Recipient</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-3 py-2 text-left">Error</th>
                </tr>
              </thead>
              <tbody>
                {deliveryHistory.map((log) => (
                  <tr
                    key={log.id}
                    className="border-b border-slate-100 hover:bg-slate-50"
                  >
                    <td className="px-3 py-2 text-slate-700">
                      {formatDateTime(log.created_at)}
                    </td>
                    <td className="px-3 py-2 text-slate-700">
                      {log.recipient_email}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                          log.status === "sent"
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-red-100 text-red-700"
                        }`}
                      >
                        {log.status === "sent" ? "Sent" : "Failed"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-500 text-xs">
                      {log.error_message || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Timeline */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-700 mb-3">
          Invoice Timeline
        </h2>
        <div className="space-y-3">
          {timelineEvents.map((event, index) => (
            <div key={index} className="flex gap-3 text-sm">
              <div className="flex-shrink-0 w-2 h-2 rounded-full bg-blue-500 mt-1.5" />
              <div className="flex-1">
                <div className="font-medium text-slate-900">
                  {event.event}
                </div>
                <div className="text-xs text-slate-500">
                  {formatDateTime(event.date)}
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  {event.description}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Thank you / Payment details */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700 mb-1">
            Thank you
          </h2>
          <p className="text-sm text-slate-700 whitespace-pre-line">
            {branding.thankYou}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700 mb-1">
            Payment details
          </h2>
          <div className="text-sm text-slate-700 space-y-1">
            {branding.hasAnyPaymentDetails ? (
              <>
                {branding.paymentDetails.bankName && (
                  <p>Bank: {branding.paymentDetails.bankName}</p>
                )}
                {branding.paymentDetails.bankAccountName && (
                  <p>Account name: {branding.paymentDetails.bankAccountName}</p>
                )}
                {branding.paymentDetails.bankAccountNumber && (
                  <p>Account number: {branding.paymentDetails.bankAccountNumber}</p>
                )}
                {branding.paymentDetails.bankSwift && (
                  <p>SWIFT: {branding.paymentDetails.bankSwift}</p>
                )}
                {branding.paymentDetails.bankIban && (
                  <p>IBAN: {branding.paymentDetails.bankIban}</p>
                )}
                {branding.paymentDetails.paypalHandle && (
                  <p>PayPal: {branding.paymentDetails.paypalHandle}</p>
                )}
                {branding.paymentDetails.stripeDescriptor && (
                  <p>Statement descriptor: {branding.paymentDetails.stripeDescriptor}</p>
                )}
                {paymentInstructionLines.map((line, i) => (
                  <p key={`pay-inst-${i}`} className="whitespace-pre-line">
                    {line}
                  </p>
                ))}
              </>
            ) : (
              <p className="text-slate-500">
                You can add your bank details, payment link, or instructions in Settings → Payments &amp; Defaults.
              </p>
            )}
          </div>
        </div>
      </div>
      <PaymentCommitmentPanel
        workspaceId={workspaceId}
        invoiceId={invoice.id}
        commitment={commitments[invoice.id] ?? { state: "unavailable" }}
        canManage={canManageCollection}
        canSetTerms={canSetCommitmentTerms}
        currency={commitmentCurrency}
        payments={commitmentPaymentOptions}
      />
      {canManageCollection && (
        <details open={before !== null ? true : undefined} id="commitment-history"
          className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
          <summary className="cursor-pointer font-semibold">Customer commitment history</summary>
          {!commitmentHistory ? <p className="mt-2">Commitment history unavailable.</p> : (
            <>
              {commitmentHistory.events.length === 0 && <p className="mt-2">No commitment events.</p>}
              <ol className="mt-2 space-y-2">
                {commitmentHistory.events.map(event => (
                  <li key={event.sequence} className="break-words rounded border border-slate-200 p-2">
                    <div className="font-medium">
                      {{record: "Recorded", amend: "Amended", cancel: "Canceled", attribute: "Payment linked", fulfill: "Fulfillment recorded"}[event.operation]}
                      {" · "}Terms {event.termsVersion}{" · "}{event.currency} {event.amount} by {formatDateOnlyField(event.date)}
                    </div>
                    <div>{formatWorkspaceDisplayDateTime(event.occurredAt, workspaceTimeZone)} · Actor {event.actorId}</div>
                    {event.paymentId && <div>Payment {event.paymentId} · {event.currency} {event.attributed} attributed on payment date {formatDateOnlyField(event.paymentDate)}</div>}
                    {event.reason && <p className="whitespace-pre-wrap">{event.reason}</p>}
                  </li>
                ))}
              </ol>
              {before !== null && <Link className="mr-4 text-blue-700 underline" href="?commitmentBefore=#commitment-history">Latest events</Link>}
              {commitmentHistory.next !== null && <Link className="text-blue-700 underline" href={`?commitmentBefore=${commitmentHistory.next}#commitment-history`}>Older events</Link>}
            </>
          )}
        </details>
      )}
      {canManageCollection && (
        <details className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <summary className="cursor-pointer rounded-xl px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            Internal collection controls
          </summary>
          {privateCollection?.data && !privateCollection.error ? (
            <PrivateCollectionPanel
              workspaceId={workspaceId}
              invoiceId={invoice.id}
              privateNote={privateCollection.data.privateNote}
              held={privateCollection.data.held}
              reviewDate={privateCollection.data.reviewDate}
            />
          ) : (
            <p role="status" className="border-t border-slate-200 p-4 text-sm text-slate-600">
              Private collection details are unavailable.
            </p>
          )}
        </details>
      )}
    </div>
  );
}

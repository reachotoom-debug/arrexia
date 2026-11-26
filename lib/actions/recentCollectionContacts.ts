import { parseInstant, resolveSafeTimeZone } from "@/lib/datetime/formatDateTime";
import { isOperationalReceivableInvoice } from "@/lib/receivables/operationalEligibility";
import { addCalendarDays, differenceCalendarDays } from "@/lib/reminders/ruleTrigger";
import { buildEligibleReminderCandidates, type InvoiceCandidateRow, type InvoiceDeliveryCandidateRow,
  type ReminderHistoryCandidateRow, type ReminderRuleCandidateRow } from "@/lib/reminders/getEligibleReminders";
import { compareCollectionPriority } from "@/lib/collections/priority";

export const FOLLOW_UP_LOOKAHEAD_DAYS = 90;
export const RECENT_CONTACT_PAGE_SIZE = 20;
export type RecentCollectionContact = {
  id: string; invoiceNumber: string | null; clientName: string | null; currency: string | null;
  outstanding: number; overdueDays: number; lastContactAt: string; nextEligibleDate: string | null;
};
export type RecentContactPagination = { currentPage: number; totalPages: number; totalItems: number; pageSize: number };
type ContactInputs = {
  workspaceId: string; evaluationDate: string; workspaceTimeZone: string; invoices: InvoiceCandidateRow[];
  rules: ReminderRuleCandidateRow[]; historyRows: ReminderHistoryCandidateRow[];
  invoiceDeliveryRows: InvoiceDeliveryCandidateRow[]; clientEmailsByClientId: Map<string, string | null>;
  recentPage?: number; recentPageSize?: number;
};

/** Select the complete population first. Only the visible page needs a projection. */
export function selectRecentCollectionContactPage(params: Pick<ContactInputs,
  "evaluationDate" | "workspaceTimeZone" | "invoices" | "historyRows" | "recentPage" | "recentPageSize">) {
  // Same locale/options as the canonical calendar helper, but reuse one formatter
  // for this read instead of allocating one per historical contact.
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: resolveSafeTimeZone(params.workspaceTimeZone), year: "numeric", month: "2-digit", day: "2-digit" });
  const latestByInvoice = new Map<string, string>();
  for (const entry of params.historyRows) {
    if (entry.status !== "sent" || entry.channel !== "email" || !entry.sent_at) continue;
    const instant = parseInstant(entry.sent_at);
    if (!instant) continue;
    const age = differenceCalendarDays(params.evaluationDate, formatter.format(instant));
    if (age === null || age < 0 || age >= 30) continue;
    const previous = latestByInvoice.get(entry.invoice_id);
    if (!previous || Date.parse(entry.sent_at) > Date.parse(previous)) latestByInvoice.set(entry.invoice_id, entry.sent_at);
  }
  const contacts: RecentCollectionContact[] = params.invoices.filter(invoice => latestByInvoice.has(invoice.id) &&
    isOperationalReceivableInvoice({ archivedAt: invoice.archived_at, baseStatus: invoice.base_status,
      outstanding: invoice.outstanding, clientIsActive: invoice.client_is_active, clientArchivedAt: invoice.client_archived_at }))
    .map(invoice => ({ id: invoice.id, invoiceNumber: invoice.invoice_number, clientName: invoice.client_name,
      currency: invoice.currency, outstanding: invoice.outstanding, overdueDays: invoice.overdue_days ?? 0,
      lastContactAt: latestByInvoice.get(invoice.id)!, nextEligibleDate: null })).sort(compareCollectionPriority);
  const pageSize = Math.max(1, Math.trunc(params.recentPageSize ?? RECENT_CONTACT_PAGE_SIZE));
  const totalPages = Math.max(1, Math.ceil(contacts.length / pageSize));
  const currentPage = Math.min(totalPages, Math.max(1, Math.trunc(params.recentPage ?? 1) || 1));
  return { contacts: contacts.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    pagination: { currentPage, totalPages, totalItems: contacts.length, pageSize } };
}

/** Read-only rule projection; never a scheduled send or payment prediction. */
export function buildRecentCollectionContactPage(params: ContactInputs) {
  const page = selectRecentCollectionContactPage(params);
  const ids = new Set(page.contacts.map(contact => contact.id));
  const pending = new Map(params.invoices.filter(invoice => ids.has(invoice.id)).map(invoice => [invoice.id, invoice]));
  const historyRows = params.historyRows.filter(row => ids.has(row.invoice_id));
  const invoiceDeliveryRows = params.invoiceDeliveryRows.filter(row => ids.has(row.invoice_id));
  const nextByInvoice = new Map<string, string>();
  if (params.rules.length > 0) {
    for (let day = 0; day <= FOLLOW_UP_LOOKAHEAD_DAYS && pending.size > 0; day++) {
      const evaluationDate = addCalendarDays(params.evaluationDate, day)!;
      const candidates = buildEligibleReminderCandidates({ ...params, historyRows, invoiceDeliveryRows,
        evaluationDate, invoices: [...pending.values()] });
      for (const candidate of candidates) {
        if (!candidate.clientEmail) continue;
        nextByInvoice.set(candidate.invoiceId, evaluationDate);
        pending.delete(candidate.invoiceId);
      }
    }
  }
  return { ...page, contacts: page.contacts.map(contact => ({ ...contact, nextEligibleDate: nextByInvoice.get(contact.id) ?? null })) };
}

/** Unpaged pure helper retained for small deterministic eligibility regressions. */
export function buildRecentCollectionContacts(params: ContactInputs): RecentCollectionContact[] {
  return buildRecentCollectionContactPage({ ...params, recentPage: 1, recentPageSize: Number.MAX_SAFE_INTEGER }).contacts;
}

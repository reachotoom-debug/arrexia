import Link from "next/link";
import { PaginationBar } from "@/components/PaginationBar";
import { formatCurrency } from "@/lib/format/currency";
import { formatDateOnlyField, formatWorkspaceDisplayDateTime } from "@/lib/datetime/formatDateTime";
import { FOLLOW_UP_LOOKAHEAD_DAYS, type RecentCollectionContact, type RecentContactPagination } from "@/lib/actions/recentCollectionContacts";

export function RecentlyContacted({ workspaceId, workspaceTimeZone, contacts, unavailable = false, pagination, queryParams }: {
  workspaceId: string; workspaceTimeZone: string; contacts: RecentCollectionContact[]; unavailable?: boolean;
  pagination?: RecentContactPagination; queryParams?: Record<string, string | string[] | undefined>;
}) {
  return (
    <section aria-labelledby="recent-contacts-heading" className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <h2 id="recent-contacts-heading" className="text-sm font-semibold text-slate-900">Recently contacted — still outstanding</h2>
      <p className="mt-1 text-sm text-slate-600">Successful reminder emails in the last 30 workspace calendar days, including today. Follow-up dates reflect current rules and balances; they are not scheduled sends.</p>
      <Link href={`/${workspaceId}/reminders?tab=history`} className="mt-2 inline-block text-sm font-medium text-blue-600 hover:underline">View reminder history</Link>
      {unavailable ? <p role="status" className="mt-3 text-sm text-slate-700">Recent-contact details are unavailable. Review reminder history before contacting a client again.</p> : contacts.length === 0 ?
        <p className="mt-3 text-sm text-slate-600">No outstanding collectible invoices with a successful email in this period.</p> :
        <ul className="mt-3 divide-y divide-slate-200">
          {contacts.map(contact => <li key={contact.id} className="grid min-w-0 gap-2 py-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="min-w-0 break-words"><Link href={`/${workspaceId}/invoices/${contact.id}`} className="font-medium text-blue-600 hover:underline">{contact.invoiceNumber ?? contact.id}</Link><p className="text-sm text-slate-700">{contact.clientName ?? "—"}</p></div>
            <div className="min-w-0 break-words text-sm text-slate-700"><p>Remaining: <strong>{formatCurrency(contact.outstanding, { currency: contact.currency })} {contact.currency}</strong></p><p>Last successful email: {formatWorkspaceDisplayDateTime(contact.lastContactAt, workspaceTimeZone)}</p></div>
            <p className="text-sm text-slate-700">{contact.nextEligibleDate ? <>Next eligible follow-up: {formatDateOnlyField(contact.nextEligibleDate)}</> : <>No rule-eligible occurrence found within {FOLLOW_UP_LOOKAHEAD_DAYS} days under current rules and contact details. This does not mean a follow-up is scheduled.</>}</p>
          </li>)}
        </ul>}
      {pagination && pagination.totalPages > 1 && !unavailable ? <nav aria-label="Recently contacted pagination" className="min-w-0 [&>div]:flex-wrap [&>div]:gap-3 [&>div>div:last-child]:flex-wrap"><PaginationBar currentPage={pagination.currentPage} totalPages={pagination.totalPages} totalItems={pagination.totalItems} itemLabel="recently contacted invoices" basePath={`/${workspaceId}/actions`} queryParams={queryParams} pageParamKey="recentPage" /></nav> : null}
    </section>
  );
}

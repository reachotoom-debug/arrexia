import Link from "next/link";
import { Fragment } from "react";
import { InvoiceRiskBadge } from "@/components/invoices/InvoiceRiskBadge";
import { COLLECTION_ORDER_DESCRIPTION, collectionRecommendation } from "@/lib/collections/priority";
import { RecentlyContacted } from "./RecentlyContacted";
import {
  BellRing,
  DollarSign,
  ListChecks,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";
import { clsx } from "clsx";
import { formatMoney } from "@/lib/utils/format-money";
import { formatDateOnlyField } from "@/lib/datetime/formatDateTime";
import { milestoneReasonLabel } from "@/lib/actions/collectionActivity";
import {
  CAUGHT_UP_ACTIONS_EMPTY,
  FIRST_RUN_ACTIONS_EMPTY,
  hasNeverEnteredCollectionsWorkflow,
} from "@/lib/onboarding/workspaceOnboardingState";
import {
  formatOverduePortfolioEmptyContext,
  NO_ACTIONS_SCHEDULED_TODAY,
  shouldShowOverduePortfolioEmptyState,
} from "@/lib/actions/dailyActionCenterPresentation";
import { EmptyState } from "@/components/ui/state";
import { PaginationBar } from "@/components/PaginationBar";
import { HorizontalScrollArea } from "@/components/table/HorizontalScrollArea";
import {
  TABLE_BASE,
  TABLE_CELL_TEXT_COL,
  TABLE_MIN_WIDTH_INNER,
  TABLE_ROW,
  TABLE_TD,
  TABLE_TD_RIGHT,
  TABLE_TH,
  TABLE_TH_RIGHT,
} from "@/components/table/tableShell";
import { CollectionActionCell } from "./CollectionActionCell";
import { PaymentCommitmentSummary } from "@/components/collections/PaymentCommitmentSummary";
import type { CommitmentSummary } from "@/lib/collections/paymentCommitments";
import { collectionHoldLabel, type CollectionHoldStatus } from "@/lib/collections/holdStatus";
import type {
  ActionReason,
  DailyActionCenterData,
  DailyActionCenterPagination,
} from "@/lib/actions/types";

type DailyActionCenterViewProps = {
  workspaceId: string;
  canApproveFinalNotice?: boolean;
  data: DailyActionCenterData;
  holds: Record<string, CollectionHoldStatus>;
  commitments?: Record<string, CommitmentSummary>;
  greeting: string;
  pagination: DailyActionCenterPagination;
  queryParams?: Record<string, string | string[] | undefined>;
};

function reasonLabel(reason: ActionReason): string {
  switch (reason.type) {
    case "reminder_due":
      return "Reminder eligible";
    case "newly_overdue":
      return "Newly overdue";
    case "aging_milestone":
      return milestoneReasonLabel(reason.milestoneDays);
  }
}

function reasonBadgeClass(reason: ActionReason): string {
  switch (reason.type) {
    case "reminder_due":
      return "bg-blue-50 text-blue-700 ring-blue-200";
    case "newly_overdue":
      return "bg-amber-50 text-amber-800 ring-amber-200";
    case "aging_milestone":
      return reason.milestoneDays >= 30
        ? "bg-rose-50 text-rose-800 ring-rose-200"
        : "bg-orange-50 text-orange-800 ring-orange-200";
  }
}

function SummaryMetric({
  label,
  value,
  detail,
  icon: Icon,
  iconClassName,
  iconBackgroundClassName,
  valueClassName = "text-slate-900",
}: {
  label: string;
  value: string;
  detail?: string;
  icon: LucideIcon;
  iconClassName: string;
  iconBackgroundClassName: string;
  valueClassName?: string;
}) {
  return (
    <div className="flex min-h-[110px] items-center gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <div
        className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${iconBackgroundClassName}`}
        aria-hidden="true"
      >
        <Icon className={`h-6 w-6 ${iconClassName}`} strokeWidth={2} />
      </div>

      <div className="min-w-0">
        <p className="text-xs font-medium text-slate-600">{label}</p>

        <p
          className={`mt-1 text-xl font-semibold tabular-nums sm:text-2xl ${valueClassName}`}
        >
          {value}
        </p>

        {detail ? (
          <p className="mt-1 text-xs leading-snug text-slate-500">
            {detail}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function formatCashRequiringAttention(
  summary: DailyActionCenterData["summary"]
): { value: string; detail?: string } {
  const { requiringAttentionByCurrency } = summary;

  if (requiringAttentionByCurrency.length === 0) {
    return { value: formatMoney(0, summary.requiringAttentionCurrency) };
  }

  if (requiringAttentionByCurrency.length === 1) {
    const only = requiringAttentionByCurrency[0]!;
    return { value: formatMoney(only.amount, only.currency) };
  }

  return {
    value: requiringAttentionByCurrency
      .map((row) => formatMoney(row.amount, row.currency))
      .join(" · "),
    detail: "Totals shown separately by currency.",
  };
}

export function DailyActionCenterView({
  workspaceId,
  canApproveFinalNotice,
  data,
  holds,
  commitments,
  greeting,
  pagination,
  queryParams,
}: DailyActionCenterViewProps) {
  const { summary, collectionActions, businessName } = data;
  const priorityOffset = (pagination.currentPage - 1) * pagination.pageSize;

  if (summary.actionsTodayCount === 0) {
    const onboardingSignals = {
      invoiceCount: summary.sentInvoiceCount,
      sentInvoiceCount: summary.sentInvoiceCount,
    };
    const isFirstRun = hasNeverEnteredCollectionsWorkflow(onboardingSignals);
    const hasOverduePortfolio = shouldShowOverduePortfolioEmptyState(summary);

    const emptyCopy = isFirstRun
      ? FIRST_RUN_ACTIONS_EMPTY
      : hasOverduePortfolio
        ? {
            title: NO_ACTIONS_SCHEDULED_TODAY.title,
            message: formatOverduePortfolioEmptyContext({
              overdueCollectibleCount: summary.overdueCollectibleCount,
              overdueCollectibleByCurrency: summary.overdueCollectibleByCurrency,
              defaultCurrency: summary.requiringAttentionCurrency,
            }),
          }
        : CAUGHT_UP_ACTIONS_EMPTY;

    return (
      <div className="space-y-6">
        <header className="space-y-1">
          <p className="text-sm font-medium text-slate-600">{greeting}</p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Today&apos;s Collections
          </h1>
          <p className="text-sm text-slate-500">
            Here&apos;s what needs your attention today.
          </p>
        </header>
        <EmptyState
          title={emptyCopy.title}
          message={emptyCopy.message}
          actionLabel={
            isFirstRun
              ? "Create invoice"
              : hasOverduePortfolio
                ? "View Collections"
                : undefined
          }
          actionHref={
            isFirstRun
              ? `/${workspaceId}/invoices/new`
              : hasOverduePortfolio
                ? `/${workspaceId}/collections`
                : undefined
          }
        />
        <RecentlyContacted workspaceId={workspaceId} workspaceTimeZone={data.workspaceTimeZone}
          contacts={data.recentContacts ?? []} unavailable={data.recentContactsUnavailable}
          pagination={data.recentContactPagination} queryParams={queryParams} />
      </div>
    );
  }

  const cashAttention = formatCashRequiringAttention(summary);

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <p className="text-sm font-medium text-slate-600">{greeting}</p>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Today&apos;s Collections
        </h1>
        <p className="text-sm text-slate-500">
          Here&apos;s what needs your attention today.
        </p>
      </header>

      <section aria-label="Today's collection summary" className="space-y-3">
        <h2 className="sr-only">Collection summary</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <SummaryMetric
            label="Actions today"
            value={String(summary.actionsTodayCount)}
            icon={ListChecks}
            iconClassName="text-blue-600"
            iconBackgroundClassName="bg-blue-50"
            detail={
              summary.actionsTodayCount === 1
                ? "Invoice requires action"
                : "Invoices require action"
            }
          />
          <SummaryMetric
            label="Eligible reminders"
            value={String(summary.remindersDueCount)}
            icon={BellRing}
            iconClassName="text-violet-600"
            iconBackgroundClassName="bg-violet-50"
            detail="Eligibility does not mean scheduled or sent"
          />
          <SummaryMetric
            label="Age/amount review: clients"
            value={String(summary.highRiskCustomerCount)}
            icon={ShieldAlert}
            iconClassName="text-rose-600"
            iconBackgroundClassName="bg-rose-50"
            detail={
              "Overdue ≥60 days or ≥5,000 outstanding in invoice currency"
            }
          />
          <SummaryMetric
            label="Cash requiring attention"
            value={cashAttention.value}
            icon={DollarSign}
            iconClassName="text-amber-600"
            iconBackgroundClassName="bg-amber-50"
            valueClassName="wrap-anywhere text-amber-700"
            detail={cashAttention.detail}
          />
        </div>
      </section>

      <p className="text-sm text-slate-600">
        {data.automationEnabled === false
          ? `Automation is off. ${summary.remindersDueCount} eligible reminder${summary.remindersDueCount === 1 ? " requires" : "s require"} manual action. Review and send individually.`
          : data.automationEnabled === true
            ? "Automation is on. Eligible reminders are checked again before sending; eligibility does not guarantee delivery."
            : "Automation status is unavailable. Check reminder settings before relying on automatic sending."}{" "}
        <Link href={`/${workspaceId}/settings?section=reminders`} className="font-medium text-blue-600 hover:underline">
          Reminder settings
        </Link>
      </p>

      <section
        aria-label="Prioritized collection work queue"
        className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden"
      >
        <div className="border-b border-slate-200 px-4 py-2.5 sm:px-5">
          <h2 className="text-sm font-semibold text-slate-900">Prioritized work queue</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {COLLECTION_ORDER_DESCRIPTION} Only today&apos;s actionable invoices are shown.
          </p>
        </div>
        <HorizontalScrollArea
          className="w-full min-w-0"
          viewportClassName="overflow-x-auto scrollbar-thin scrollbar-transparent"
        >
          <div className={TABLE_MIN_WIDTH_INNER}>
            <table className={TABLE_BASE}>
              <thead className="bg-slate-50/80">
                <tr className="border-b border-slate-100 text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  <th className={`${TABLE_TH} py-2 whitespace-nowrap`}>Priority</th>
                  <th className={`min-w-[10rem] ${TABLE_TH} py-2 text-left`}>Client / Invoice</th>
                  <th className={`${TABLE_TH} py-2 whitespace-nowrap text-left`}>Why now</th>
                  <th className={`hidden md:table-cell ${TABLE_TH} py-2 whitespace-nowrap text-left`}>
                    Due / Aging
                  </th>
                  <th className={clsx(TABLE_TH, TABLE_TH_RIGHT, "py-2 whitespace-nowrap")}>
                    Outstanding
                  </th>
                  <th className={`hidden lg:table-cell ${TABLE_TH} py-2 text-left`}>
                    Recommended
                  </th>
                  <th className={`${TABLE_TH} py-2 whitespace-nowrap text-left min-w-[11rem]`}>
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {collectionActions.map((item, index) => (
                  <Fragment key={item.id}>
                  {(index === 0 || item.currency !== collectionActions[index - 1].currency) && (
                    <tr className="bg-slate-50"><th colSpan={7} scope="rowgroup" className="px-4 py-2 text-left text-xs font-semibold text-slate-700">{item.currency || "Currency not specified"}</th></tr>
                  )}
                  <tr className={clsx(TABLE_ROW, "align-top")}>
                    <td className={`${TABLE_TD} py-2.5 text-sm whitespace-nowrap`}>
                      <div className="flex flex-col gap-0.5">
                        <span className="font-medium tabular-nums text-slate-700">
                          #{item.priorityWithinCurrency ?? priorityOffset + index + 1}
                        </span>
                        <InvoiceRiskBadge overdueDays={item.overdueDays} outstanding={item.outstanding} isOverdue={item.overdueDays > 0} />
                        {holds[item.id] === "clear" && collectionRecommendation(item.overdueDays, item.outstanding) ? (
                          <span className="text-xs font-semibold text-red-800" title={collectionRecommendation(item.overdueDays, item.outstanding)!}>Escalate</span>
                        ) : null}
                      </div>
                    </td>
                    <td className={clsx(TABLE_TD, TABLE_CELL_TEXT_COL, "py-2.5 text-sm")}>
                      <div className="font-medium text-slate-900 break-words">
                        {item.clientName ?? "—"}
                      </div>
                      <Link
                        href={`/${workspaceId}/invoices/${item.id}`}
                        className="mt-0.5 inline-block text-sm font-medium text-blue-600 hover:underline"
                      >
                        {item.invoiceNumber ?? item.id.slice(0, 8)}
                      </Link>
                      {commitments?.[item.id] && commitments[item.id].state !== "none" && (
                        <div className="mt-1 max-w-52 text-xs text-slate-600">
                          <PaymentCommitmentSummary commitment={commitments[item.id]} />
                        </div>
                      )}
                    </td>
                    <td className={`${TABLE_TD} py-2.5`}>
                      <div className="flex flex-wrap gap-1 max-w-[14rem]">
                        {holds[item.id] === "clear" && item.reasons.map((reason) => (
                          <span
                            key={`${reason.type}-${
                              reason.type === "aging_milestone" ? reason.milestoneDays : "base"
                            }`}
                            className={clsx(
                              "inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset",
                              reasonBadgeClass(reason)
                            )}
                          >
                            {reasonLabel(reason)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td
                      className={clsx(
                        "hidden md:table-cell",
                        TABLE_TD,
                        "py-2.5 text-sm text-slate-700 whitespace-nowrap"
                      )}
                    >
                      <div>{formatDateOnlyField(item.dueDate)}</div>
                      <div className="text-xs text-red-600">
                        {item.overdueDays > 0
                          ? `${item.overdueDays} day${item.overdueDays === 1 ? "" : "s"} overdue`
                          : "Not overdue"}
                      </div>
                    </td>
                    <td
                      className={clsx(
                        TABLE_TD,
                        TABLE_TD_RIGHT,
                        "py-2.5 text-sm font-semibold tabular-nums text-slate-900 whitespace-nowrap"
                      )}
                    >
                      {formatMoney(item.outstanding, item.currency ?? "USD")}
                    </td>
                    <td
                      className={clsx(
                        "hidden lg:table-cell",
                        TABLE_TD,
                        "py-2.5 text-sm font-medium text-slate-800 max-w-[10rem]"
                      )}
                    >
                      {holds[item.id] === "clear" ? item.recommendedAction ?? "—" : "—"}
                    </td>
                    <td className={clsx(TABLE_TD, "py-2.5 text-sm whitespace-nowrap")}>
                      {holds[item.id] !== "clear" ? (
                        <span className="font-medium text-amber-800">{collectionHoldLabel(holds[item.id])}</span>
                      ) : item.execution ? (
                        <CollectionActionCell
                          workspaceId={workspaceId}
                          canApproveFinalNotice={canApproveFinalNotice}
                          invoiceId={item.id}
                          invoiceNumber={item.invoiceNumber}
                          clientName={item.clientName}
                          clientPhone={item.clientPhone}
                          clientCountry={item.clientCountry}
                          businessName={businessName}
                          outstanding={item.outstanding}
                          currency={item.currency}
                          dueDate={item.dueDate}
                          daysOverdue={item.overdueDays}
                          evaluationDate={data.evaluationDate}
                          execution={item.execution}
                        />
                      ) : null}
                    </td>
                  </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </HorizontalScrollArea>
        {pagination.totalPages > 1 ? (
          <div className="border-t border-slate-100 px-4 py-3 sm:px-5">
            <PaginationBar
              currentPage={pagination.currentPage}
              totalPages={pagination.totalPages}
              totalItems={pagination.totalItems}
              itemLabel={`action${pagination.totalItems !== 1 ? "s" : ""}`}
              basePath={`/${workspaceId}/actions`}
              queryParams={queryParams}
            />
          </div>
        ) : null}
      </section>

      <RecentlyContacted workspaceId={workspaceId} workspaceTimeZone={data.workspaceTimeZone}
        contacts={data.recentContacts ?? []} unavailable={data.recentContactsUnavailable}
          pagination={data.recentContactPagination} queryParams={queryParams} />

      <p className="text-sm text-slate-500">
        <Link
          href={`/${workspaceId}/collections`}
          className="font-medium text-blue-600 hover:underline"
        >
          View full overdue portfolio →
        </Link>
      </p>
    </div>
  );
}

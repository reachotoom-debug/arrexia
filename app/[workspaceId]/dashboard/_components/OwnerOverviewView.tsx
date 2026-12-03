import { formatYearMonth } from "@/lib/dashboard/paymentMonthlySeries";
import { RevenueOverviewChart } from "@/components/dashboard/RevenueOverviewChart";
import { StatusFunnelChart } from "@/components/dashboard/StatusFunnelChart";
import { ChartEmptyState } from "./ChartEmptyState";
import { ObservedPaymentSpeedTable, PaymentObservationPeriod } from "./ObservedPaymentSpeed";
import { WeeklyProjectedReceipts } from "@/components/collections/PaymentProjectionDisplays";
import type { DashboardData } from "../_types/dashboard";

interface OwnerOverviewViewProps {
  data: DashboardData;
  workspaceId?: string;
}

function hasOwnerOverviewData(data: DashboardData): boolean {
  const funnel = data.ownerOverview?.funnel ?? [];
  const invoicedMonthly = data.series?.invoicedMonthly ?? [];
  const collectedMonthly = data.series?.collectedMonthly ?? [];
  const totalInvoiced12m = data.summary?.totalInvoiced12m ?? 0;
  const totalCollected12m = data.summary?.totalCollected12m ?? 0;

  return (
    totalInvoiced12m > 0 ||
    totalCollected12m > 0 ||
    funnel.some((item) => (item.count ?? 0) > 0 || (item.amount ?? 0) > 0) ||
    invoicedMonthly.some((item) => (item.amount ?? 0) > 0) ||
    collectedMonthly.some((item) => (item.amount ?? 0) > 0)
  );
}

export function OwnerOverviewView({ data, workspaceId }: OwnerOverviewViewProps) {
  const funnel = data.ownerOverview?.funnel ?? [];
  const invoicedMonthly = data.series?.invoicedMonthly ?? [];
  const collectedMonthly = data.series?.collectedMonthly ?? [];
  const totalInvoiced12m = data.summary?.totalInvoiced12m ?? 0;

  const paymentSpeed = data.ownerOverview.paymentSpeed;

  const revenueChartData = invoicedMonthly.map((inv) => {
    const collected = collectedMonthly.find(row => row.month === inv.month)?.amount ?? 0;
    const monthLabel = inv.month
      ? formatYearMonth(inv.month)
      : "—";

    return {
      month: monthLabel,
      invoiced: inv.amount ?? 0,
      collected,
    };
  });

  const funnelChartData = funnel.map((item) => ({
    status: item.status ?? "draft",
    count: item.count ?? 0,
    amount: item.amount ?? 0,
  }));

  return (
    <div className="space-y-6">
      {hasOwnerOverviewData(data) ? <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <RevenueOverviewChart
          data={revenueChartData}
          workspaceId={workspaceId}
          totalInvoiced={totalInvoiced12m}
          paymentsCount={0}
          currency={data.defaultCurrency ?? "USD"}
        />
        <StatusFunnelChart
          data={funnelChartData}
          workspaceId={workspaceId}
          currency={data.defaultCurrency ?? "USD"}
        />
      </div> : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-6">
          <ChartEmptyState
            title="No dashboard data yet"
            description="Create your first client, invoice, or payment to populate owner insights."
            href={workspaceId ? `/${workspaceId}/invoices/new` : undefined}
            actionLabel={workspaceId ? "Create invoice" : undefined}
          />
        </div>
      )}
      <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <h2 className="text-sm font-semibold text-slate-900">Observed payment speed ({paymentSpeed.summary.label})</h2>
        <PaymentObservationPeriod windowStart={paymentSpeed.windowStart} windowEnd={paymentSpeed.windowEnd} />
        <h3 className="mt-4 text-sm font-medium text-slate-700">By full-payment month</h3>
        <ObservedPaymentSpeedTable group="Month" rows={paymentSpeed.monthly.map(row => ({ ...row, label: formatYearMonth(row.key) }))} />
        <h3 className="mt-4 text-sm font-medium text-slate-700">By client</h3>
        <ObservedPaymentSpeedTable group="Client" rows={paymentSpeed.clients} />
      </section>
      {data.ownerOverview.paymentProjection && (
        <WeeklyProjectedReceipts projection={data.ownerOverview.paymentProjection} currency={paymentSpeed.summary.label} />
      )}
    </div>
  );
}

import type { PaymentSpeedRow } from "../_utils/dashboardOverviewMetrics";
import { formatDateOnlyField } from "@/lib/datetime/formatDateTime";

const daysFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

function formatRelativeToDue(days: number | null) {
  if (days === null) return "Unavailable";
  if (days === 0) return "0 days (on time on average)";
  const magnitude = Math.abs(days);
  return `${magnitude < 0.1 ? "<0.1" : daysFormat.format(magnitude)} days ${days < 0 ? "early" : "late"}`;
}

export function PaymentObservationPeriod({ windowStart, windowEnd }: {
  windowStart: string | null;
  windowEnd: string;
}) {
  return (
    <p className="mt-1 text-xs text-slate-600">
      {windowStart
        ? `Recorded full payments from ${formatDateOnlyField(windowStart)} to ${formatDateOnlyField(windowEnd)} (inclusive).`
        : "Observation period unavailable."}
    </p>
  );
}

export function PaymentSpeedSummary({ row }: { row: PaymentSpeedRow }) {
  if (!row.count) return <p className="mt-3 text-sm text-slate-700">No qualifying settlements</p>;
  return (
    <dl className="mt-3 grid gap-3 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-3">
      <div>
        <dt className="text-xs text-slate-600">Qualifying settlements</dt>
        <dd className="font-semibold tabular-nums">{row.count}</dd>
      </div>
      <div>
        <dt className="text-xs text-slate-600">Average days to pay</dt>
        <dd className="font-semibold tabular-nums">{row.daysToPay === null ? "Unavailable" : daysFormat.format(row.daysToPay)}</dd>
      </div>
      <div>
        <dt className="text-xs text-slate-600">Average timing vs. due date</dt>
        <dd className="font-semibold tabular-nums">{formatRelativeToDue(row.daysRelativeToDue)}</dd>
      </div>
    </dl>
  );
}

export function ObservedPaymentSpeedTable({ group, rows }: { group: string; rows: PaymentSpeedRow[] }) {
  if (!rows.length) return <p className="mt-2 text-sm text-slate-600">No qualifying settlements</p>;
  return (
    <div className="mt-2 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label={`Observed payment speed by ${group.toLowerCase()}`}>
      <table className="w-full text-left text-sm text-slate-700">
        {rows.some(row => row.count === 0) && (
          <caption className="caption-bottom p-2 text-left text-xs text-slate-600">
            Both averages are unavailable for rows with no qualifying settlements.
          </caption>
        )}
        <thead className="border-b border-slate-200 text-xs text-slate-600">
          <tr>
            <th scope="col" className="p-2">{group}</th>
            <th scope="col" className="p-2">Qualifying invoices</th>
            <th scope="col" className="p-2">Avg. days to pay</th>
            <th scope="col" className="p-2">Avg. timing vs. due date</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.key} className="border-b border-slate-100">
              <th scope="row" className="wrap-anywhere p-2 font-medium">{row.label}</th>
              <td className="p-2">{row.count}</td>
              <td className="p-2">{row.count === 0 || row.daysToPay === null ? "Unavailable" : daysFormat.format(row.daysToPay)}</td>
              <td className="p-2">{row.count === 0 ? "Unavailable" : formatRelativeToDue(row.daysRelativeToDue)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

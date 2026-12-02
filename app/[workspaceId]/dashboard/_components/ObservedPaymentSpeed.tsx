import type { PaymentSpeedRow } from "../_utils/dashboardOverviewMetrics";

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
      Full-payment dates {windowStart ? `${windowStart} through ${windowEnd}` : "in the observation period"} (workspace calendar).
      Days to pay are measured from invoice issue to full payment.
    </p>
  );
}

export function ObservedPaymentSpeedTable({ group, rows }: { group: string; rows: PaymentSpeedRow[] }) {
  if (!rows.length) return <p className="mt-2 text-sm text-slate-600">Unavailable · 0 qualifying invoices</p>;
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full text-left text-sm text-slate-700">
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
              <th scope="row" className="p-2 font-medium">{row.label}</th>
              <td className="p-2">{row.count}</td>
              <td className="p-2">{row.daysToPay === null ? "Unavailable" : daysFormat.format(row.daysToPay)}</td>
              <td className="p-2">{formatRelativeToDue(row.daysRelativeToDue)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

import { currencyFractionDigits, PROJECTION_HOLD_LIMIT, type PaymentEstimate, type WeeklyProjection } from "@/lib/dashboard/paymentProjection";
import { formatDateOnlyField } from "@/lib/datetime/formatDateTime";

export function EstimatedPaymentDate({ estimate }: { estimate: PaymentEstimate | null }) {
  return (
    <div className="grid min-w-0 grid-cols-[1fr_auto] gap-x-2 gap-y-1 border-y border-slate-100 py-2">
      <dt className="text-slate-500">Estimated payment date</dt>
      <dd className="text-right font-medium">{estimate?.date ? formatDateOnlyField(estimate.date) : "Unavailable"}</dd>
      <dd className="col-span-full text-xs text-slate-600">
        Estimated—not a customer promise.
        {estimate?.start && (
          <span className="block">
            {estimate.count} qualifying {estimate.count === 1 ? "invoice" : "invoices"} · {formatDateOnlyField(estimate.start)} to {formatDateOnlyField(estimate.end)}
          </span>
        )}
      </dd>
    </div>
  );
}

function formatMinor(amount: number, currency: string) {
  const digits = currencyFractionDigits(currency);
  const value = String(amount).padStart(digits + 1, "0");
  const whole = BigInt(digits ? value.slice(0, -digits) : value).toLocaleString("en");
  return digits ? `${whole}.${value.slice(-digits)}` : whole;
}

export function WeeklyProjectedReceipts({ projection, currency }: { projection: WeeklyProjection; currency: string }) {
  const allWeeksZero = projection.state === "ready" && projection.weeks.every(week => week.total === 0);
  return (
    <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <h2 className="text-sm font-semibold text-slate-900">Weekly projected receipts ({currency})</h2>
      {projection.state === "unavailable" ? (
        <p className="text-sm text-slate-700">
          <strong>Unavailable.</strong>{" "}
          {projection.reason === "hold_limit"
            ? "The hold-check limit was exceeded. No partial totals are shown."
            : "Required invoice, payment, commitment or hold data could not be verified."}
        </p>
      ) : (
        <>
          {allWeeksZero && (
            <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              <p className="font-semibold">No receipts allocated to these weeks</p>
              <p className="mt-1">Cash may still be received during this period.</p>
            </div>
          )}
          <p className="wrap-anywhere text-sm font-medium text-slate-900">
            Unprojected eligible outstanding: {currency} {formatMinor(projection.unprojected, currency)}
          </p>
          <p className="text-xs text-slate-600">
            Excluded from projection: {projection.exclusions.held} on hold and {projection.exclusions.needsReview} needing review.
            {" "}Past promises excluded from promised receipts: {projection.exclusions.pastPromises}.
          </p>
          <details open={!allWeeksZero}>
            <summary className="cursor-pointer text-sm font-medium text-slate-700">Weekly breakdown</summary>
            <div className="mt-2 max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label={`Weekly receipt projections in ${currency}`}>
              <table className="w-full min-w-[30rem] text-left text-sm">
                <thead className="text-xs text-slate-600">
                  <tr>
                    <th scope="col" className="p-2">Workspace week</th>
                    <th scope="col" className="p-2 text-right">Customer promised</th>
                    <th scope="col" className="p-2 text-right">Estimated</th>
                    <th scope="col" className="p-2 text-right">Projected receipts</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {projection.weeks.map(week => (
                    <tr key={week.start}>
                      <th scope="row" className="p-2 font-normal">
                        {formatDateOnlyField(week.start)} to {formatDateOnlyField(week.end)}
                      </th>
                      <td className="p-2 text-right tabular-nums">{formatMinor(week.promised, currency)}</td>
                      <td className="p-2 text-right tabular-nums">{formatMinor(week.estimated, currency)}</td>
                      <td className="p-2 text-right font-medium tabular-nums">{formatMinor(week.total, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
      <details className="text-xs text-slate-600">
        <summary className="cursor-pointer font-medium">How receipts are projected</summary>
        <p className="mt-2">
          The horizon covers the current partial week and three Monday–Sunday weeks. Customer promises and
          estimates are separate from actual receipts and contractual due totals. Estimates use qualifying
          settlements over the preceding 12 months for the same client and currency. Active future promises
          reserve the promised amount even when the promised date is beyond the horizon.
        </p>
        <p className="mt-2">
          Disputes are excluded when recorded as collection holds. The projection checks up to {PROJECTION_HOLD_LIMIT} candidate
          holds per currency and is unavailable if required data cannot be verified.
        </p>
      </details>
    </section>
  );
}

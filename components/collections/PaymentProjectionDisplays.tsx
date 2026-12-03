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
  return (
    <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <h2 className="text-sm font-semibold text-slate-900">Weekly projected receipts ({currency})</h2>
      <p className="text-xs text-slate-600">
        Current partial week plus three Monday–Sunday weeks. Projected receipts are separate from actual receipts
        and contractual due totals.
      </p>
      {projection.state === "unavailable" ? (
        <p className="text-sm text-slate-700">
          <strong>Unavailable.</strong>{" "}
          {projection.reason === "hold_limit"
            ? `More than ${PROJECTION_HOLD_LIMIT} invoices require hold checks. No partial totals are shown.`
            : "Required invoice, payment, commitment or hold data could not be verified."}
        </p>
      ) : (
        <>
          <div className="max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label={`Weekly receipt projections in ${currency}`}>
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
          <p className="text-xs text-slate-600">
            {currency} {formatMinor(projection.unprojected, currency)} of eligible outstanding is outside the projection.
            {" "}{projection.exclusions.held} held candidates and {projection.exclusions.needsReview} commitments needing review
            were excluded. {projection.exclusions.pastPromises} past promises were excluded from promised receipts.
          </p>
        </>
      )}
      <p className="text-xs text-slate-600">
        Disputes are excluded when recorded as collection holds. Up to {PROJECTION_HOLD_LIMIT} hold checks per currency.
      </p>
    </section>
  );
}

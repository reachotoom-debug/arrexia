import { addCalendarDays, differenceCalendarDays } from "@/lib/datetime/workspaceCalendar";
import { getWorkspaceCalendarDateNow } from "@/lib/datetime/workspaceCalendar";
import { resolvePaymentBusinessDate } from "@/lib/payments/paymentBusinessDate";

const ELIGIBLE_PAYMENT_STATUSES = new Set(["completed", "paid", null]);

export type PaymentRowForDashboard = {
  amount: number | string | null;
  net_amount?: number | string | null;
  payment_date: string | null;
  created_at: string | null;
  status: string | null;
};

function toNumber(value: number | string | null | undefined): number {
  if (value == null) return 0;
  if (typeof value === "number") return value;
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isEligiblePaymentStatus(status: string | null): boolean {
  return ELIGIBLE_PAYMENT_STATUSES.has(status);
}

/** Measure from invoice issue to the recorded payment that covers the balance. */
export function getObservedPaymentDays(
  invoices: ReadonlyArray<{
    id: string;
    totalAmount: number;
    outstanding: number;
    issueDate: string | null;
  }>,
  payments: ReadonlyArray<PaymentRowForDashboard & { invoice_id: string | null }>,
  businessDate: string
): Map<string, number> {
  const observedDays = new Map<string, number>();
  const start = addCalendarDays(businessDate, -89);
  if (!start) return observedDays;
  const settled = new Map(invoices.filter((invoice) =>
    invoice.totalAmount > 0 && invoice.outstanding <= 0 && invoice.issueDate
  ).map((invoice) => [invoice.id, invoice]));
  const dated = new Map<string, Array<{ date: string; amount: number }>>();
  const ambiguous = new Set<string>();
  for (const payment of payments) {
    const id = payment.invoice_id;
    if (!id || !settled.has(id) || !isEligiblePaymentStatus(payment.status)) continue;
    const amount = toNumber(payment.net_amount ?? payment.amount);
    if (amount === 0) continue;
    const date = payment.payment_date;
    if (!date || addCalendarDays(date, 0) !== date) {
      ambiguous.add(id);
      continue;
    }
    if (date > businessDate) continue;
    // A signed reversal leaves the final settlement date ambiguous in this metric.
    if (amount < 0) {
      ambiguous.add(id);
      continue;
    }
    const group = dated.get(id) ?? [];
    group.push({ date, amount });
    dated.set(id, group);
  }
  for (const [id, group] of dated) {
    if (ambiguous.has(id)) continue;
    const invoice = settled.get(id)!;
    if (addCalendarDays(invoice.issueDate!, 0) !== invoice.issueDate) continue;
    let paid = 0;
    for (const payment of group.sort((a, b) => a.date.localeCompare(b.date))) {
      paid += payment.amount;
      // Ignore rounding noise only, rather than treating a real shortfall as paid.
      if (paid + Number.EPSILON * Math.max(paid, invoice.totalAmount) < invoice.totalAmount) continue;
      const days = differenceCalendarDays(payment.date, invoice.issueDate!);
      if (payment.date >= start && days !== null && days >= 0) {
        observedDays.set(id, days);
      }
      break;
    }
  }
  return observedDays;
}

export function summarizeOverdueAging(
  invoices: ReadonlyArray<{ overdueDays: number; outstanding: number }>
) {
  const bands = [
    { label: "1–30 days", count: 0, amount: 0 },
    { label: "31–60 days", count: 0, amount: 0 },
    { label: "61+ days", count: 0, amount: 0 },
  ];
  for (const { overdueDays, outstanding } of invoices) {
    if (!Number.isInteger(overdueDays) || overdueDays < 1 || outstanding <= 0) continue;
    const band = bands[overdueDays <= 30 ? 0 : overdueDays <= 60 ? 1 : 2];
    band.count++;
    band.amount += outstanding;
  }
  return bands;
}

export function averageObservedPaymentDays(days: Iterable<number>): number | null {
  let total = 0;
  let count = 0;
  for (const value of days) {
    total += value;
    count++;
  }
  return count ? Math.round(total / count) : null;
}

export function sumPaymentsReceivedInLast30CalendarDays(
  payments: PaymentRowForDashboard[],
  workspaceTimeZone: string | null | undefined,
  now: Date = new Date()
): { amount: number; count: number; windowStart: string; windowEnd: string } {
  const windowEnd =
    getWorkspaceCalendarDateNow(workspaceTimeZone, now) ?? now.toISOString().slice(0, 10);
  const windowStart = addCalendarDays(windowEnd, -29) ?? windowEnd;

  let amount = 0;
  let count = 0;

  for (const payment of payments) {
    if (!isEligiblePaymentStatus(payment.status)) {
      continue;
    }

    const businessDate = resolvePaymentBusinessDate({
      paymentDate: payment.payment_date,
      createdAt: payment.created_at,
      workspaceTimeZone,
    });

    if (!businessDate || businessDate < windowStart || businessDate > windowEnd) {
      continue;
    }

    amount += toNumber(payment.net_amount ?? payment.amount);
    count += 1;
  }

  return { amount, count, windowStart, windowEnd };
}

/** Avg issue-to-due days on fully paid invoices (not finance DSO). */
export function calculateAveragePaymentTermsDays(
  invoices: Array<{
    outstanding: number;
    issueDate: string | null;
    dueDate: string | null;
  }>,
  windowStart: Date
): number | null {
  const fullyPaid = invoices.filter(
    (inv) => inv.outstanding <= 0 && inv.issueDate && new Date(inv.issueDate) >= windowStart
  );

  if (fullyPaid.length === 0) {
    return null;
  }

  const daysToPay: number[] = [];
  for (const inv of fullyPaid) {
    if (!inv.dueDate) continue;
    const days = differenceCalendarDays(inv.dueDate, inv.issueDate!);
    if (days !== null && days >= 0) daysToPay.push(days);
  }

  if (daysToPay.length === 0) {
    return null;
  }

  return Math.round(daysToPay.reduce((sum, days) => sum + days, 0) / daysToPay.length);
}

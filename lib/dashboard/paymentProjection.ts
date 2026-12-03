import { getObservedSettlements, type PaymentRowForDashboard } from "@/app/[workspaceId]/dashboard/_utils/dashboardOverviewMetrics";
import type { CommitmentSummary } from "@/lib/collections/paymentCommitments";
import type { CollectionHoldStatus } from "@/lib/collections/holdStatus";
import { addCalendarDays, differenceCalendarDays } from "@/lib/datetime/workspaceCalendar";

export const PROJECTION_HOLD_LIMIT = 50;
const MINIMUM_SAMPLES = 5;
type Money = number | string | null;

export type ProjectionInvoice = {
  id: string;
  workspaceId: string;
  clientId: string | null;
  currency: string | null;
  issueDate: string | null;
  dueDate: string | null;
  totalAmount: Money;
  outstanding: Money;
  baseStatus: string | null;
  clientIsActive?: boolean | null;
  clientArchivedAt?: string | null;
  archivedAt?: string | null;
};

type ProjectionPayment = PaymentRowForDashboard & { invoice_id: string | null; currency: string | null };
type Samples = { workspaceId: string; currency: string; start: string | null; end: string; byClient: Map<string, number[]> };
export type PaymentEstimate = { date: string | null; count: number; start: string | null; end: string };
type Week = { start: string; end: string; promised: number; estimated: number; total: number };
export type WeeklyProjection =
  | { state: "unavailable"; reason: "incomplete" | "hold_limit" }
  | { state: "ready"; weeks: Week[]; unprojected: number; exclusions: { held: number; needsReview: number; pastPromises: number } };

export function explicitCurrency(value: string | null | undefined) {
  const currency = value?.trim().toUpperCase() ?? "";
  return /^[A-Z]{3}$/.test(currency) ? currency : null;
}

function validDate(date: string | null | undefined): date is string {
  return !!date && addCalendarDays(date, 0) === date;
}

function historicalEligible(invoice: ProjectionInvoice) {
  const status = invoice.baseStatus?.trim().toLowerCase();
  return !!status && !["draft", "void", "canceled", "cancelled"].includes(status) && !invoice.archivedAt;
}

export function projectionEligible(invoice: ProjectionInvoice) {
  return historicalEligible(invoice) && !!invoice.clientId &&
    invoice.clientIsActive === true && !invoice.clientArchivedAt;
}

export function buildSettlementSamples(
  invoices: readonly ProjectionInvoice[], payments: readonly ProjectionPayment[],
  workspaceId: string, currency: string, businessDate: string,
): Samples {
  const priorDate = validDate(businessDate)
    ? String(Number(businessDate.slice(0, 4)) - 1).padStart(4, "0") + businessDate.slice(4)
    : null;
  const start = priorDate === null ? null :
    addCalendarDays(priorDate, 0) === priorDate ? priorDate : priorDate.endsWith("-02-29") ? priorDate.slice(0, -2) + "28" : null;
  const byClient = new Map<string, number[]>();
  const sample = { workspaceId, currency, start, end: businessDate, byClient };
  if (!start) return sample;
  const observed = getQualifyingSettlementObservations(invoices, payments, workspaceId, currency, businessDate, start);
  for (const { invoice, paymentDate } of observed) {
    const days = differenceCalendarDays(paymentDate, invoice.dueDate!);
    if (days === null || !invoice.clientId) continue;
    const values = byClient.get(invoice.clientId) ?? [];
    values.push(days);
    byClient.set(invoice.clientId, values);
  }
  for (const values of byClient.values()) values.sort((a, b) => a - b);
  return sample;
}

export function getQualifyingSettlementObservations(
  invoices: readonly ProjectionInvoice[], payments: readonly ProjectionPayment[],
  workspaceId: string, currency: string, businessDate: string, start: string,
) {
  const settled = invoices.filter(invoice => invoice.workspaceId === workspaceId &&
    explicitCurrency(invoice.currency) === currency && invoice.clientId && historicalEligible(invoice) &&
    invoice.outstanding !== null && Number(invoice.outstanding) === 0 &&
    Number.isFinite(Number(invoice.totalAmount)) && Number(invoice.totalAmount) > 0 &&
    validDate(invoice.issueDate) && validDate(invoice.dueDate) && invoice.dueDate >= invoice.issueDate);
  const settledIds = new Set(settled.map(invoice => invoice.id));
  const ambiguous = new Set<string>();
  const dated = payments.filter(payment => {
    if (!payment.invoice_id || !settledIds.has(payment.invoice_id)) return false;
    const effective = payment.status === null || payment.status === "paid" || payment.status === "completed";
    if (!effective) return false;
    const amount = payment.net_amount ?? payment.amount;
    if (amount === null || !Number.isFinite(Number(amount)) ||
      (Number(amount) !== 0 && explicitCurrency(payment.currency) !== currency)) {
      ambiguous.add(payment.invoice_id);
      return false;
    }
    return true;
  });
  // Reconstruct settlement from the complete payment history before applying the window.
  const observed = getObservedSettlements(settled.filter(invoice => !ambiguous.has(invoice.id))
    .map(invoice => ({ ...invoice, outstanding: 0, totalAmount: Number(invoice.totalAmount) })), dated, businessDate, start);
  return settled.flatMap(invoice => {
    const observation = observed.get(invoice.id);
    return observation ? [{ invoice, ...observation }] : [];
  });
}

export function estimatePaymentDate(invoice: ProjectionInvoice, samples: Samples, businessDate: string): PaymentEstimate {
  const days = invoice.clientId && invoice.workspaceId === samples.workspaceId &&
    explicitCurrency(invoice.currency) === samples.currency ? samples.byClient.get(invoice.clientId) ?? [] : [];
  const count = days.length;
  const result = { date: null as string | null, count, start: samples.start, end: samples.end };
  if (count < MINIMUM_SAMPLES || samples.end !== businessDate || !projectionEligible(invoice) ||
    (toMinorUnits(invoice.outstanding,samples.currency) ?? 0) <= 0 ||
    !validDate(invoice.dueDate) || !validDate(invoice.issueDate) || invoice.dueDate < invoice.issueDate) return result;
  const middle = Math.floor(count / 2);
  const median = count % 2 === 0 ? (days[middle - 1] + days[middle]) / 2 : days[middle];
  const date = addCalendarDays(invoice.dueDate, Math.round(median));
  return { ...result, date: date && date >= businessDate && date >= invoice.issueDate ? date : null };
}

export function currencyFractionDigits(currency: string) {
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function toMinorUnits(amount: Money, currency: string): number | null {
  if (amount === null || explicitCurrency(currency) !== currency) return null;
  const match = String(amount).match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) return null;
  const digits = currencyFractionDigits(currency);
  // A numeric JSON value cannot preserve every minor unit at this magnitude.
  if (typeof amount === "number" && amount * Number.EPSILON >= 10 ** -digits) return null;
  const fraction = (match[2] ?? "").replace(/0+$/, "");
  if (fraction.length > digits) return null;
  const units = Number(match[1] + fraction.padEnd(digits, "0"));
  return Number.isSafeInteger(units) ? units : null;
}

export function projectionWeeks(businessDate: string): Week[] {
  if (!validDate(businessDate)) return [];
  const weekday = new Date(businessDate + "T00:00:00Z").getUTCDay();
  const throughSunday = (7 - weekday) % 7;
  return Array.from({ length: 4 }, (_, i) => ({
    start: i === 0 ? businessDate : addCalendarDays(businessDate, throughSunday + (i - 1) * 7 + 1)!,
    end: addCalendarDays(businessDate, throughSunday + i * 7)!,
    promised: 0, estimated: 0, total: 0,
  }));
}

export function selectProjectionInvoices(invoices: readonly ProjectionInvoice[], workspaceId: string, currency: string) {
  const selected: Array<{ invoice: ProjectionInvoice; outstanding: number }> = [];
  const seen = new Set<string>();
  for (const invoice of invoices) {
    if (invoice.workspaceId !== workspaceId || explicitCurrency(invoice.currency) !== currency || !projectionEligible(invoice)) continue;
    const outstanding = toMinorUnits(invoice.outstanding, currency);
    if (outstanding === null || seen.has(invoice.id)) return null;
    seen.add(invoice.id);
    if (outstanding > 0) selected.push({ invoice, outstanding });
  }
  return selected;
}

export async function projectWeeklyReceipts({ invoices, commitments, samples, businessDate, currency, readHold }: {
  invoices: readonly ProjectionInvoice[];
  commitments: Record<string, CommitmentSummary>;
  samples: Samples;
  businessDate: string;
  currency: string;
  readHold: (id: string) => Promise<CollectionHoldStatus>;
}): Promise<WeeklyProjection> {
  const unavailable = { state: "unavailable", reason: "incomplete" } as const;
  const weeks = projectionWeeks(businessDate);
  if (weeks.length !== 4 || samples.currency !== currency || samples.end !== businessDate || !samples.start) return unavailable;
  const selected = selectProjectionInvoices(invoices, samples.workspaceId, currency);
  if (!selected) return unavailable;
  const exclusions = { held: 0, needsReview: 0, pastPromises: 0 };
  const candidates: Array<{ id: string; promiseWeek?: Week; estimateWeek?: Week; promised: number; estimated: number }> = [];
  let gross = 0;
  for (const { invoice, outstanding } of selected) {
    gross += outstanding;
    if (!Number.isSafeInteger(gross)) return unavailable;
    const commitment = commitments[invoice.id];
    if (!commitment || commitment.state === "unavailable" ||
      commitment.state === "invoice_closed" || commitment.state === "settled_unverified") return unavailable;
    if (commitment.state === "needs_review") { exclusions.needsReview++; continue; }
    if (commitment.state === "past_date") exclusions.pastPromises++;
    let promised = 0;
    let promiseWeek: Week | undefined;
    if (commitment.state === "active" || commitment.state === "partial") {
      if (commitment.currency !== currency || !validDate(commitment.date)) return unavailable;
      const amount = toMinorUnits(commitment.amount, currency);
      const attributed = toMinorUnits(commitment.attributed, currency);
      if (amount === null || attributed === null || amount === 0 || attributed >= amount) return unavailable;
      if (commitment.date >= businessDate) {
        promised = Math.min(outstanding, amount - attributed);
        promiseWeek = weeks.find(week => commitment.date >= week.start && commitment.date <= week.end);
      } else exclusions.pastPromises++;
    }
    const date = estimatePaymentDate(invoice, samples, businessDate).date;
    const estimateWeek = date && outstanding > promised ? weeks.find(week => date >= week.start && date <= week.end) : undefined;
    if (promiseWeek || estimateWeek) candidates.push({
      id: invoice.id, promiseWeek, estimateWeek, promised, estimated: outstanding - promised,
    });
  }
  if (candidates.length > PROJECTION_HOLD_LIMIT) return { state: "unavailable", reason: "hold_limit" };
  let allocated = 0;
  // Bound concurrent RPCs as well as total requests. No week is returned on a partial read.
  for (let start = 0; start < candidates.length; start += 10) {
    const batch = candidates.slice(start, start + 10);
    let holds: CollectionHoldStatus[];
    try { holds = await Promise.all(batch.map(item => readHold(item.id))); } catch { return unavailable; }
    for (const [index, item] of batch.entries()) {
      if (holds[index] === "held") { exclusions.held++; continue; }
      if (holds[index] !== "clear") return unavailable;
      if (item.promiseWeek) {
        item.promiseWeek.promised += item.promised;
        item.promiseWeek.total += item.promised;
        allocated += item.promised;
      }
      if (item.estimateWeek) {
        item.estimateWeek.estimated += item.estimated;
        item.estimateWeek.total += item.estimated;
        allocated += item.estimated;
      }
    }
  }
  return { state: "ready", weeks, unprojected: gross - allocated, exclusions };
}

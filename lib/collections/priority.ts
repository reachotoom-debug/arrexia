import { shouldRecommendEscalation } from "./portfolioSummary";

export const COLLECTION_ORDER_DESCRIPTION = "Grouped by currency; escalation first, then outstanding amount, overdue days and invoice ID.";
export const ESCALATION_RECOMMENDATION = "Escalate: ask the account owner to review and contact the client directly.";

export function collectionRecommendation(overdueDays: number, outstanding: number): string | null {
  return shouldRecommendEscalation(overdueDays, outstanding) ? ESCALATION_RECOMMENDATION : null;
}

export function compareCollectionPriority(
  a: { id: string; currency?: string | null; outstanding: number; overdueDays: number },
  b: { id: string; currency?: string | null; outstanding: number; overdueDays: number }
): number {
  // Group before comparing amounts. Unknown currencies form their own group.
  const currencyA = a.currency?.trim().toUpperCase() || "";
  const currencyB = b.currency?.trim().toUpperCase() || "";
  if (currencyA !== currencyB) return currencyA < currencyB ? -1 : 1;
  const escalation = Number(shouldRecommendEscalation(b.overdueDays, b.outstanding)) -
    Number(shouldRecommendEscalation(a.overdueDays, a.outstanding));
  return escalation || b.outstanding - a.outstanding || b.overdueDays - a.overdueDays ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

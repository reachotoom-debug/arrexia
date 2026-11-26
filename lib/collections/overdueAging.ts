/** Presentation only. Legacy priority keys remain internal; amounts never select a band. */
export const OVERDUE_AGING_LABELS = {
  low: "1–14 days overdue",
  medium: "15–59 days overdue",
  high: "60+ days overdue",
} as const;

export const LEGACY_PRIORITY_FILTER_NOTICE = "Saved priority links now select overdue aging bands using days only. The previous amount-based priority classification no longer selects these results.";

export function resolveInvoiceAgingView<T extends string>(status: string, view: T): T | "default" {
  return status === "archived" && view.startsWith("smart-") ? "default" : view;
}

export type OverdueAgingInput = {
  overdueDays: number;
  outstanding: number;
  isOverdue: boolean;
  archivedAt?: string | null;
  status?: string | null;
};

export function getOverdueAgingBand(invoice: OverdueAgingInput): keyof typeof OVERDUE_AGING_LABELS | null {
  if (!invoice.isOverdue || invoice.archivedAt != null ||
      ["paid", "draft", "void"].includes(invoice.status ?? "") ||
      !Number.isFinite(invoice.outstanding) || invoice.outstanding <= 0 ||
      !Number.isInteger(invoice.overdueDays) || invoice.overdueDays < 1) return null;
  return invoice.overdueDays >= 60 ? "high" : invoice.overdueDays >= 15 ? "medium" : "low";
}

/** Apply the same read-only aging filter before count, sorting and pagination. */
export function applyOverdueAgingFilter<T extends {
  eq(column: string, value: unknown): T;
  gt(column: string, value: unknown): T;
  gte(column: string, value: unknown): T;
  lte(column: string, value: unknown): T;
}>(query: T, band: keyof typeof OVERDUE_AGING_LABELS | "all"): T {
  if (band === "all") return query;
  const overdue = query.eq("display_status", "overdue").gt("outstanding", 0);
  if (band === "high") return overdue.gte("overdue_days", 60);
  if (band === "medium") return overdue.gte("overdue_days", 15).lte("overdue_days", 59);
  return overdue.gte("overdue_days", 1).lte("overdue_days", 14);
}

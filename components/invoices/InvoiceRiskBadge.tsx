"use client";

import { useId } from "react";

// Explain the canonical invoices_view risk_level; never recalculate or change it here.
const PRIORITY = {
  high: { symbol: "!", label: "High priority", rule: "Invoice is overdue and (60+ days overdue or 5,000+ outstanding in the invoice currency).", style: "bg-red-100 text-red-700 border-red-300" },
  medium: { symbol: "~", label: "Medium priority", rule: "Invoice is overdue, the high-priority rule does not apply, and it is 15–59 days overdue.", style: "bg-orange-100 text-orange-700 border-orange-300" },
  low: { symbol: "•", label: "Low priority", rule: "Invoice is overdue, the high-priority rule does not apply, and it is 1–14 days overdue.", style: "bg-yellow-100 text-yellow-700 border-yellow-300" },
} as const;

export function InvoiceRiskBadge({ risk }: { risk: "high" | "medium" | "low" | "none" }) {
  const descriptionId = useId();
  if (risk === "none") return null;
  const priority = PRIORITY[risk];
  const explanation = `${priority.label}: ${priority.rule}`;
  return (
    <>
      <span tabIndex={0} aria-label={priority.label} aria-describedby={descriptionId} title={explanation}
        className={`inline-flex shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${priority.style}`}>
        <span aria-hidden="true">{priority.symbol}</span>
      </span>
      <span id={descriptionId} className="sr-only">{explanation}</span>
    </>
  );
}

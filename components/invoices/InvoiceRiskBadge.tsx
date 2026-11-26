"use client";

import { useId } from "react";
import { getOverdueAgingBand, OVERDUE_AGING_LABELS, type OverdueAgingInput } from "@/lib/collections/overdueAging";

// Aging presentation is independent of the retained internal priority classification.
const PRIORITY = {
  high: { style: "bg-red-100 text-red-700 border-red-300" },
  medium: { style: "bg-orange-100 text-orange-700 border-orange-300" },
  low: { style: "bg-yellow-100 text-yellow-700 border-yellow-300" },
} as const;

export function InvoiceRiskBadge(invoice: OverdueAgingInput) {
  const descriptionId = useId();
  const risk = getOverdueAgingBand(invoice);
  if (!risk) return null;
  const priority = PRIORITY[risk];
  const label = OVERDUE_AGING_LABELS[risk];
  const explanation = `${label}. Based only on overdue days, not balance, credit risk or payment predictions. Collection ordering and escalation are separate.`;
  return (
    <>
      <span tabIndex={0} aria-label={label} aria-describedby={descriptionId} title={explanation}
        className={`inline-flex shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${priority.style}`}>
        {label}
      </span>
      <span id={descriptionId} className="sr-only">{explanation}</span>
    </>
  );
}

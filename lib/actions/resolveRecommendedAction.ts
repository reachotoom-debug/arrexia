import type { ActionReason } from "./types";
import type { CollectionActionExecution } from "./resolveCollectionActionExecution";
import { collectionRecommendation } from "@/lib/collections/priority";

/**
 * Deterministic recommended next step derived from existing reasons and execution mode.
 * Does not call AI or invent workflow states.
 */
export function resolveRecommendedAction(params: {
  reasons: ActionReason[];
  execution: CollectionActionExecution;
  isHighRisk: boolean;
  overdueDays?: number;
  outstanding?: number;
}): string {
  const { reasons, execution, isHighRisk } = params;

  const escalation = collectionRecommendation(params.overdueDays ?? 0, params.outstanding ?? 0);
  if (escalation) return escalation;

  if (execution.mode === "view_only") {
    return "Review invoice";
  }

  const hasReminderDue = reasons.some((reason) => reason.type === "reminder_due");
  const hasMilestone = reasons.some((reason) => reason.type === "aging_milestone");
  const hasNewlyOverdue = reasons.some((reason) => reason.type === "newly_overdue");

  if (hasReminderDue) {
    return isHighRisk ? "Prioritize follow-up" : "Review and send email";
  }

  if (hasMilestone) {
    return isHighRisk ? "Prioritize follow-up" : "Follow up today";
  }

  if (hasNewlyOverdue) {
    return isHighRisk ? "Prioritize follow-up" : "Send first follow-up";
  }

  if (execution.mode === "manual" || execution.mode === "rule_bound") {
    return isHighRisk ? "Prioritize follow-up" : "Send follow-up";
  }

  return "Review invoice";
}

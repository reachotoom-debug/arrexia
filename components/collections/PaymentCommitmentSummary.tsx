import type { CommitmentSummary } from "@/lib/collections/paymentCommitments";
import { formatDateOnlyField } from "@/lib/datetime/formatDateTime";

const labels = {
  active: "Recorded",
  partial: "Partially verified",
  past_date: "Past promised date · unverified",
  settled_unverified: "Invoice settled · promise unverified",
  invoice_closed: "Invoice closed · promise unverified",
  canceled: "Canceled",
  fulfilled: "Fulfilled on time",
  fulfilled_late: "Fulfilled late",
  needs_review: "Needs review",
};

export function PaymentCommitmentSummary({ commitment }: { commitment: CommitmentSummary }) {
  if (commitment.state === "none") return <span>No customer commitment recorded.</span>;
  if (commitment.state === "unavailable") return <span>Customer commitment unavailable.</span>;
  return (
    <div className="min-w-0 whitespace-normal break-words">
      <div className="font-medium">Customer promised {commitment.currency} {commitment.amount} by {formatDateOnlyField(commitment.date)}</div>
      <div>
        {labels[commitment.state]}
        {commitment.fulfilledOn && (commitment.state === "fulfilled" || commitment.state === "fulfilled_late")
          ? ` · ${formatDateOnlyField(commitment.fulfilledOn)}` : null}
        {commitment.attributed && /[1-9]/.test(commitment.attributed) &&
          ["partial", "past_date", "settled_unverified"].includes(commitment.state)
          ? ` · ${commitment.currency} ${commitment.attributed} verified` : null}
      </div>
    </div>
  );
}

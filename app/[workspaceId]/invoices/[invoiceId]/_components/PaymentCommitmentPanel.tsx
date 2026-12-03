"use client";

import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { PaymentCommitmentSummary } from "@/components/collections/PaymentCommitmentSummary";
import type { CommitmentSummary } from "@/lib/collections/paymentCommitments";
import { formatDateOnlyField } from "@/lib/datetime/formatDateTime";
import { savePaymentCommitment } from "../paymentCommitmentActions";

const field = "w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5";
const button = "rounded-md border border-slate-300 px-3 py-1.5 font-medium disabled:opacity-50";

type ReceiptChoice = { id: string; date: string; amount: string };
type Operation = "record" | "amend" | "cancel" | "attribute";
const actionLabels: Record<Operation, string> = {
  record: "Record customer commitment",
  amend: "Amend remaining terms",
  cancel: "Cancel commitment",
  attribute: "Link payment evidence",
};
const successLabels: Record<Operation, string> = {
  record: "Customer commitment recorded.",
  amend: "Customer commitment amended.",
  cancel: "Customer commitment canceled.",
  attribute: "Payment evidence linked.",
};

type View = { workspaceId: string; invoiceId: string; sequence: number | null; canManage: boolean };
type Request = Pick<View, "workspaceId" | "invoiceId"> & { sequence: number; operation: Operation };
type Feedback = { kind: "success" | "error"; text: string; request: Request };

function matchesView(request: Request, view: View, succeeded = false) {
  return view.canManage && request.workspaceId === view.workspaceId && request.invoiceId === view.invoiceId &&
    (request.sequence === view.sequence || (succeeded && request.sequence + 1 === view.sequence));
}

function CommitmentForm({ operation, currency, payments, busy, saving, error, onSubmit, onEdit }: {
  operation: Operation;
  currency: string;
  payments: ReceiptChoice[];
  busy: boolean;
  saving: boolean;
  error?: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onEdit: () => void;
}) {
  const terms = operation === "record" || operation === "amend";
  return (
    <details className="rounded-md border border-slate-200 p-2">
      <summary className="cursor-pointer font-medium">{actionLabels[operation]}</summary>
      <form method="post" onSubmit={onSubmit} onChange={onEdit} className="mt-2 space-y-3">
        <fieldset disabled={busy} className="min-w-0 space-y-3">
        <input type="hidden" name="operation" value={operation} />
        {terms && (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="min-w-0">Customer promised date
                <input name="date" type="date" className={field} required />
              </label>
              <label className="min-w-0">{operation === "amend" ? "Revised remaining amount" : "Promised amount"} ({currency})
                <input name="amount" inputMode="decimal" className={field} maxLength={29} required />
              </label>
            </div>
            <label className="flex items-start gap-2">
              <input name="confirmed" type="checkbox" className="mt-1 shrink-0" required />
              The customer reported this date and amount.
            </label>
            {operation === "amend" && (
              <label className="flex items-start gap-2">
                <input name="replaceTerms" type="checkbox" className="mt-1 shrink-0" required />
                These are revised remaining terms. Previously linked payments stay with the prior version.
              </label>
            )}
          </>
        )}
        {operation === "attribute" && (
          <label className="block min-w-0">Recorded payment
            <select name="paymentId" className={field} defaultValue="" required>
              <option value="" disabled>Select payment evidence</option>
              {payments.map(payment => (
                <option key={payment.id} value={payment.id}>
                  {formatDateOnlyField(payment.date)} · {currency} {payment.amount} · {payment.id.slice(0, 8)}
                </option>
              ))}
            </select>
            <span className="block text-xs text-slate-600">Payments from before the current terms were recorded cannot count.</span>
          </label>
        )}
        <label className="block">
          {terms ? "Reason (required for a past date)" :
            operation === "attribute" ? "Reconciliation reason (required for same-day payment)" : "Cancellation reason (optional)"}
          <textarea name="reason" className={field} rows={2} maxLength={1000} />
        </label>
        <button className={button} type="submit">{saving ? "Saving…" : actionLabels[operation]}</button>
        </fieldset>
        {error && <p role="alert" className="text-red-700">{error}</p>}
      </form>
    </details>
  );
}

export function PaymentCommitmentPanel({ workspaceId, invoiceId, commitment, canManage, canSetTerms, currency, payments }: {
  workspaceId: string;
  invoiceId: string;
  commitment: CommitmentSummary;
  canManage: boolean;
  canSetTerms: boolean;
  currency: string;
  payments: ReceiptChoice[];
}) {
  const sequence = "sequence" in commitment ? commitment.sequence : commitment.state === "none" ? 0 : null;
  const view = { workspaceId, invoiceId, sequence, canManage };
  const committedView = useRef(view);
  const activeRequest = useRef<Request | null>(null);
  const [pending, setPending] = useState<Request | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  useLayoutEffect(() => {
    const previous = committedView.current;
    if (previous.workspaceId !== workspaceId || previous.invoiceId !== invoiceId || !canManage) {
      activeRequest.current = null;
    }
    committedView.current = { workspaceId, invoiceId, sequence, canManage };
  }, [workspaceId, invoiceId, sequence, canManage]);
  useLayoutEffect(() => () => { activeRequest.current = null; }, []);

  // Feedback stays in the panel when a save replaces a form with the next invoice sequence.
  const visibleFeedback = feedback && matchesView(feedback.request, view, feedback.kind === "success") ? feedback : null;
  const busy = pending !== null && matchesView(pending, view, true);

  async function submit(event: FormEvent<HTMLFormElement>, operation: Operation) {
    event.preventDefault();
    if (!canManage || sequence === null || activeRequest.current) return;
    const form = new FormData(event.currentTarget);
    const request = { workspaceId, invoiceId, sequence, operation };
    activeRequest.current = request;
    setPending(request);
    setFeedback(null);
    let message: string;
    try {
      message = await savePaymentCommitment(workspaceId, invoiceId, sequence, "", form);
    } catch {
      message = "Could not save the commitment.";
    }
    if (activeRequest.current !== request) return;
    activeRequest.current = null;
    setPending(null);
    const succeeded = message === "Commitment updated.";
    if (!matchesView(request, committedView.current, succeeded)) return;
    setFeedback({
      kind: succeeded ? "success" : "error",
      text: succeeded ? successLabels[operation] : message,
      request,
    });
  }

  const operations: Operation[] = [];
  if (canManage && commitment.state !== "unavailable") {
    if (["none", "canceled", "fulfilled", "fulfilled_late"].includes(commitment.state)) {
      if (canSetTerms) operations.push("record");
    } else {
      if (canSetTerms) operations.push("amend");
      if (payments.length > 0 && !["needs_review", "invoice_closed"].includes(commitment.state)) operations.push("attribute");
      operations.push("cancel");
    }
  }
  return (
    <section id="payment-commitment" aria-labelledby="payment-commitment-title"
      className="min-w-0 space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
      <h2 id="payment-commitment-title" className="font-semibold">Customer payment commitment</h2>
      <PaymentCommitmentSummary commitment={commitment} />
      <p role="status" aria-atomic="true" className={visibleFeedback?.kind === "success" ? "text-emerald-800" : "sr-only"}>
        {visibleFeedback?.kind === "success" ? visibleFeedback.text : ""}
      </p>
      {operations.map(operation => (
        <CommitmentForm
          key={`${workspaceId}-${invoiceId}-${operation}-${sequence}`}
          {...{ operation, currency, payments, busy }}
          saving={busy && pending?.operation === operation}
          error={visibleFeedback?.kind === "error" && visibleFeedback.request.operation === operation ? visibleFeedback.text : undefined}
          onSubmit={event => { void submit(event, operation); }}
          onEdit={() => setFeedback(current => current?.kind === "error" && current.request.operation === operation ? null : current)}
        />
      ))}
    </section>
  );
}

"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { updatePrivateCollection } from "@/app/[workspaceId]/collections/privateCollectionActions";
import { Button } from "@/components/ui/button";
import { formatDateOnlyField } from "@/lib/datetime/formatDateTime";

type Operation = "note" | "hold" | "release";
type Feedback = { operation: Operation; state: "pending" | "success" | "error"; message: string };

const operationCopy = {
  note: { pending: "Saving private note…", success: "Private note saved", error: "Could not save the private note." },
  hold: { pending: "Placing collection hold…", success: "Collection hold placed", error: "Could not place the collection hold." },
  release: { pending: "Releasing collection hold…", success: "Collection hold released", error: "Could not release the collection hold." },
} satisfies Record<Operation, Record<Feedback["state"], string>>;

const fieldClass = "mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50";

function OperationFeedback({ feedback }: { feedback: Feedback | null }) {
  const error = feedback?.state === "error" ? feedback.message : "";
  const status = error ? null : feedback;
  return (
    <>
      <p role="status" className={!status ? "sr-only" : status.state === "success" ? "text-sm text-emerald-700" : "text-sm text-slate-600"}>
        {status?.message}
      </p>
      <p role="alert" className={error ? "text-sm text-red-700" : "sr-only"}>
        {error}
      </p>
    </>
  );
}

export function PrivateCollectionPanel({ workspaceId, invoiceId, privateNote, held, reviewDate }: {
  workspaceId: string;
  invoiceId: string;
  privateNote: string | null;
  held: boolean;
  reviewDate: string | null;
}) {
  const router = useRouter();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const pending = feedback?.state === "pending";
  const holdOperation = held ? "release" : "hold";

  async function save(form: FormData, operation: Operation) {
    setFeedback({ operation, state: "pending", message: operationCopy[operation].pending });
    try {
      const text = String(form.get("text") ?? "");
      const result = await updatePrivateCollection(operation === "hold"
        ? { workspaceId, invoiceId, operation, text, reviewDate: String(form.get("reviewDate") || "") || undefined }
        : { workspaceId, invoiceId, operation, text });
      if (result.ok) {
        setFeedback({ operation, state: "success", message: operationCopy[operation].success });
        router.refresh();
      } else {
        setFeedback({ operation, state: "error", message: result.message });
      }
    } catch {
      setFeedback({ operation, state: "error", message: operationCopy[operation].error });
    }
  }

  return (
    <div className="divide-y divide-slate-200 border-t border-slate-200">
      <section className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Private notes</h2>
        <p id="private-note-help" className="text-sm text-slate-600">
          Private notes are internal and excluded from customer documents.
        </p>
        <form method="post" onSubmit={(event) => {
          event.preventDefault();
          void save(new FormData(event.currentTarget), "note");
        }}>
          <fieldset disabled={pending} className="min-w-0 space-y-3">
            <label className="block text-sm font-medium text-slate-700">
              Private note
              <textarea key={privateNote ?? ""} name="text" defaultValue={privateNote ?? ""} maxLength={2000}
                rows={3} aria-describedby="private-note-help" className={fieldClass} />
            </label>
            <Button type="submit" variant="outline" size="sm">
              {pending && feedback.operation === "note" ? "Saving note…" : "Save private note"}
            </Button>
          </fieldset>
        </form>
        <OperationFeedback feedback={feedback?.operation === "note" ? feedback : null} />
      </section>
      <section className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">Collection hold</h2>
        {held ? (
          <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-medium">Hold active</p>
            {reviewDate && <p>Review date: {formatDateOnlyField(reviewDate)}</p>}
          </div>
        ) : <p className="text-sm text-slate-600">No collection hold.</p>}
        <p className="text-sm text-slate-600">
          Review dates are for follow-up. Holds require manual release.
          Reminders already admitted for delivery may complete. Releasing a hold does not send a reminder immediately.
        </p>
        <form key={holdOperation} method="post" onSubmit={(event) => {
          event.preventDefault();
          void save(new FormData(event.currentTarget), holdOperation);
        }}>
          <fieldset disabled={pending} className="min-w-0 space-y-3">
            <label className="block text-sm font-medium text-slate-700">
              {held ? "Release reason" : "Hold reason"}
              <textarea name="text" required maxLength={2000} rows={3} className={fieldClass} />
            </label>
            {!held && (
              <label className="block text-sm font-medium text-slate-700">
                Review date (optional)
                <input type="date" name="reviewDate" className={`${fieldClass} max-w-xs`} />
              </label>
            )}
            <Button type="submit" variant="outline" size="sm">
              {pending && feedback.operation === holdOperation
                ? (held ? "Releasing hold…" : "Placing hold…")
                : (held ? "Release hold" : "Place hold")}
            </Button>
          </fieldset>
        </form>
        <OperationFeedback feedback={feedback?.operation !== "note" ? feedback : null} />
      </section>
    </div>
  );
}

"use client";

import { useId, useState } from "react";
import { cancelReplyAddress, requestReplyAddress, resendReplyAddress } from "@/app/[workspaceId]/settings/reply-actions";
import { SettingsCard } from "@/app/[workspaceId]/settings/_components/SettingsCard";
import { Button } from "@/components/ui/button";
import { formatWorkspaceDateTime } from "@/lib/datetime/formatDateTime";
import type { ReplyState } from "@/lib/email/workspaceReplyVerification";

const operationText = {
  request: { pending: "Sending verification…", error: "The verification email could not be requested. Try again later." },
  resend: { pending: "Resending verification…", error: "Verification could not be resent. Try again later." },
  cancel: { pending: "Cancelling verification…", error: "Pending verification could not be cancelled. Try again later." },
};

export function WorkspaceReplySettings({ workspaceId, state, editable, unavailable = false, timezone }: {
  workspaceId: string;
  state: ReplyState;
  editable: boolean;
  unavailable?: boolean;
  timezone?: string | null;
}) {
  const addressId = useId();
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState<keyof typeof operationText | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null);

  async function perform(operation: keyof typeof operationText, action: () => Promise<{ message: string; error?: boolean }>) {
    setBusy(operation);
    setFeedback(null);
    try {
      const result = await action();
      setFeedback(result);
      if (operation === "request" && !result.error) setAddress("");
    } catch {
      setFeedback({ message: operationText[operation].error, error: true });
    } finally {
      setBusy(null);
    }
  }

  return (
    <SettingsCard title="Customer reply address" description="Replies to invoices and reminders go to the verified workspace address.">
      {unavailable ? (
        <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          Reply settings are unavailable. Customer emails are paused when the reply destination cannot be checked.
        </p>
      ) : !editable ? (
        <p className="text-sm text-slate-600">Workspace owners and admins can manage reply verification.</p>
      ) : (
        <>
          <div className="rounded-lg bg-slate-50 p-3 sm:p-4">
            <p className="text-xs font-medium text-slate-600">Active reply address</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <p className="min-w-0 wrap-anywhere text-sm font-semibold text-slate-900">{state.active ?? "No verified address"}</p>
              {state.active && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">Verified</span>}
            </div>
            {state.active && state.verifiedAt && (
              <p className="mt-1 text-xs text-slate-600">
                Verified <time dateTime={state.verifiedAt}>{formatWorkspaceDateTime(state.verifiedAt, timezone)}</time>
              </p>
            )}
            {!state.active && <p className="mt-1 text-sm text-slate-600">Until you verify an address, replies use the default destinations for invoices and reminders.</p>}
          </div>

          {state.pending && (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 sm:p-4">
              <p className="text-sm font-medium text-amber-900">{state.active ? "Pending replacement" : "Pending verification"}</p>
              <p className="wrap-anywhere text-sm text-slate-900">{state.pending.address}</p>
              <p className="text-xs text-slate-700">
                Link expires <time dateTime={state.pending.expiresAt}>{formatWorkspaceDateTime(state.pending.expiresAt, timezone)}</time>.
                {state.pending.delivery === "failed" ? " Verification delivery failed."
                  : state.pending.delivery === "uncertain" ? " Verification delivery is unconfirmed." : ""}
              </p>
              <p className="text-xs text-slate-700">
                {state.active && "The active address stays in use until the replacement is verified. "}
                Resending replaces the previous link.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" disabled={!!busy} onClick={() => void perform("resend", () => resendReplyAddress(workspaceId))}>
                  {busy === "resend" ? operationText.resend.pending : "Resend verification"}
                </Button>
                <Button type="button" variant="outline" disabled={!!busy} onClick={() => void perform("cancel", () => cancelReplyAddress(workspaceId))}>
                  {busy === "cancel" ? operationText.cancel.pending : "Cancel pending verification"}
                </Button>
              </div>
            </div>
          )}

          <details>
            <summary className="cursor-pointer rounded-sm text-sm font-medium text-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2">
              Change reply address
            </summary>
            <form onSubmit={event => {
              event.preventDefault();
              void perform("request", () => requestReplyAddress(workspaceId, address));
            }} className="mt-3 max-w-lg space-y-2">
              <label htmlFor={addressId} className="block text-sm font-medium text-slate-700">New reply email</label>
              <input id={addressId} name="replyAddress" type="email" required maxLength={320} autoComplete="email"
                value={address} onChange={event => setAddress(event.target.value)} disabled={!!busy}
                aria-describedby={`${addressId}-hint`}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-60" />
              <p id={`${addressId}-hint`} className="text-xs text-slate-600">
                Use a mailbox your workspace controls.
                {state.active && !state.pending && " Your current verified address stays active until the replacement is verified."}
              </p>
              <Button type="submit" disabled={!!busy}>
                {busy === "request" ? operationText.request.pending : "Send verification email"}
              </Button>
            </form>
          </details>
          <div role="status" className="text-sm text-slate-700">
            {busy ? operationText[busy].pending : !feedback?.error ? feedback?.message : null}
          </div>
          {feedback?.error && <p role="alert" className="text-sm text-red-700">{feedback.message}</p>}
        </>
      )}
    </SettingsCard>
  );
}

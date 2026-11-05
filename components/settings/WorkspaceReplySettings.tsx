"use client";
import { useState } from "react";
import type { ReplyState } from "@/lib/email/workspaceReplyVerification";
import { requestReplyAddress, resendReplyAddress, cancelReplyAddress } from "@/app/[workspaceId]/settings/reply-actions";

export function WorkspaceReplySettings({ workspaceId, state, editable, unavailable = false }: {
  workspaceId: string; state: ReplyState; editable: boolean; unavailable?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function perform(action: () => Promise<{ message: string }>) {
    setBusy(true);
    try { setMessage((await action()).message); }
    catch { setMessage("Unable to update verification. Try again later."); }
    finally { setBusy(false); }
  }
  return <section aria-labelledby="customer-replies-heading" className="my-8 w-full max-w-5xl rounded-lg border bg-background p-4 text-foreground space-y-4">
    <h2 id="customer-replies-heading" className="text-lg font-semibold">Customer reply address</h2>
    <p>Customer reply routing requires the routing migration and application release. Once both are installed, new invoice emails and manual or automatic reminders use your workspace’s verified address for customer replies, including reminders sent through custom SMTP. Without a verified address, invoices use the configured billing Reply-To and reminders use the configured collections Reply-To (normally billing@arrexia.app and collections@arrexia.app). Sender addresses are unchanged.</p>
    {unavailable ? <p role="status">Reply settings are unavailable. Customer email sending stops if its reply destination cannot be checked; it does not silently fall back.</p>
      : editable ? <>
        <p className="break-all">Verified address: {state.active ?? "No verified address"}</p>
        {state.verifiedAt && <p>Verified at: <time dateTime={state.verifiedAt}>{state.verifiedAt}</time></p>}
        {state.pending && <div className="space-y-2">
          <p className="break-all">Pending verification: {state.pending.address}</p>
          <p>Expires: <time dateTime={state.pending.expiresAt}>{state.pending.expiresAt}</time>. Delivery: {state.pending.delivery}.</p>
          <p>Your previously verified address remains selected until the replacement is verified. Resending invalidates the previous link. Wait at least 60 seconds between requests; hourly limits apply.</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={busy} onClick={() => perform(() => resendReplyAddress(workspaceId))} className="rounded border px-3 py-2 disabled:opacity-50">Resend verification</button>
            <button type="button" disabled={busy} onClick={() => perform(() => cancelReplyAddress(workspaceId))} className="rounded border px-3 py-2 disabled:opacity-50">Cancel pending verification</button>
          </div>
        </div>}
        <form onSubmit={event => {
          event.preventDefault();
          const address = new FormData(event.currentTarget).get("replyAddress");
          void perform(() => requestReplyAddress(workspaceId, String(address ?? "")));
        }} className="space-y-2">
          <label htmlFor="workspace-reply-address" className="block">Proposed customer reply email</label>
          <input id="workspace-reply-address" name="replyAddress" type="email" required maxLength={320} autoComplete="email" disabled={busy} className="w-full rounded border bg-background p-2 text-foreground disabled:opacity-50" />
          <p>Use a mailbox your workspace controls. Business contact addresses are not automatically verified.</p>
          <button type="submit" disabled={busy} className="rounded border px-3 py-2 disabled:opacity-50">Send verification</button>
        </form>
      </> : <p>Only workspace owners and admins can view or change reply verification settings.</p>}
    <p role="status" aria-live="polite">{message}</p>
  </section>;
}

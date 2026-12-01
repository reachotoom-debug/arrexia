"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { updatePrivateCollection } from "@/app/[workspaceId]/collections/privateCollectionActions";

export function PrivateCollectionPanel({ workspaceId, invoiceId, privateNote, held, reviewDate }: {
  workspaceId: string;
  invoiceId: string;
  privateNote: string | null;
  held: boolean;
  reviewDate: string | null;
}) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(form: FormData, operation: "note" | "hold" | "release") {
    setSaving(true);
    setMessage("");
    try {
      const text = String(form.get("text") ?? "");
      const result = await updatePrivateCollection(operation === "hold"
        ? { workspaceId, invoiceId, operation, text, reviewDate: String(form.get("reviewDate") || "") || undefined }
        : { workspaceId, invoiceId, operation, text });
      setMessage(result.ok ? "Saved." : result.message);
      if (result.ok) router.refresh();
    } catch {
      setMessage("Could not save collection details.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="font-semibold">Private collection notes and hold</h2>
      <form action={(form) => save(form, "note")} className="space-y-2">
        <label className="block text-sm">
          Private note
          <textarea key={privateNote ?? ""} name="text" defaultValue={privateNote ?? ""} maxLength={2000}
            className="mt-1 block w-full rounded border border-slate-300 p-2" />
        </label>
        <button disabled={saving} className="rounded border px-3 py-1 text-sm">Save private note</button>
      </form>
      <form key={String(held)} action={(form) => save(form, held ? "release" : "hold")} className="space-y-2">
        <p className="text-sm">{held ? "Collection hold active." : "No collection hold."}</p>
        <p className="text-sm text-slate-600">
          Reminders already admitted for delivery may complete. Review dates require manual release.
          Releasing a hold does not send a reminder immediately.
        </p>
        {reviewDate && <p className="text-sm">Review date {reviewDate}</p>}
        <label className="block text-sm">
          {held ? "Release reason" : "Hold reason"}
          <textarea name="text" required maxLength={2000}
            className="mt-1 block w-full rounded border border-slate-300 p-2" />
        </label>
        {!held && (
          <label className="block text-sm">
            Review date (optional)
            <input type="date" name="reviewDate" className="ml-2 rounded border border-slate-300 p-1" />
          </label>
        )}
        <button disabled={saving} className="rounded border px-3 py-1 text-sm">
          {held ? "Release hold" : "Place hold"}
        </button>
      </form>
      <p role="status" className="text-sm">{message}</p>
    </section>
  );
}

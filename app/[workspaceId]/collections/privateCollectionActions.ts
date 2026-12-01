"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth/server";
import { supabaseServer } from "@/lib/supabase/server";
import { getCollectionHoldStatus } from "@/lib/collections/holdStatus";
import { ensurePublicInvoiceUrl } from "@/lib/invoices/ensurePublicAccessToken";
import { buildCollectionWhatsAppMessage, type CollectionWhatsAppMessageInput } from "@/lib/whatsapp/buildCollectionWhatsAppMessage";
import { buildWhatsAppClickToChatUrl } from "@/lib/whatsapp/buildWhatsAppClickToChatUrl";

const invoiceScope = z.object({
  workspaceId: z.string().uuid(),
  invoiceId: z.string().uuid(),
});

const privateUpdate = invoiceScope.and(z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("note"), text: z.string().trim().max(2000) }),
  z.object({
    operation: z.literal("hold"),
    text: z.string().trim().min(1).max(2000),
    reviewDate: z.iso.date().optional(),
  }),
  z.object({ operation: z.literal("release"), text: z.string().trim().min(1).max(2000) }),
]));

export async function checkCollectionHold(workspaceId: string, invoiceId: string) {
  if (!invoiceScope.safeParse({ workspaceId, invoiceId }).success) return "unavailable";
  await requireWorkspace(workspaceId);
  return getCollectionHoldStatus(await supabaseServer(), workspaceId, invoiceId);
}

export async function prepareCollectionWhatsApp(
  workspaceId: string,
  invoiceId: string,
  phone: string | null | undefined,
  clientCountry: string | null | undefined,
  draft: string | CollectionWhatsAppMessageInput,
) {
  const status = await checkCollectionHold(workspaceId, invoiceId);
  if (status !== "clear") return { status, url: null };

  let message: string;
  if (typeof draft === "string") {
    message = draft;
  } else {
    const publicInvoiceUrl = draft.publicInvoiceUrl?.trim() ||
      await ensurePublicInvoiceUrl({ workspaceId, invoiceId });
    if (!draft.publicInvoiceUrl?.trim()) {
      const current = await checkCollectionHold(workspaceId, invoiceId);
      if (current !== "clear") return { status: current, url: null };
    }
    message = buildCollectionWhatsAppMessage({ ...draft, publicInvoiceUrl });
  }
  return { status, url: buildWhatsAppClickToChatUrl({ phone, clientCountry, message }) };
}

export async function updatePrivateCollection(input: z.input<typeof privateUpdate>) {
  const parsed = privateUpdate.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Enter a valid note or reason." } as const;

  const { workspaceId, invoiceId, operation, text } = parsed.data;
  const { membership } = await requireWorkspace(workspaceId);
  if (membership.role !== "owner" && membership.role !== "admin") {
    return { ok: false, message: "Collection management requires an owner or admin." } as const;
  }

  try {
    const { error } = await (await supabaseServer()).rpc("manage_invoice_collection", {
      p_workspace_id: workspaceId,
      p_invoice_id: invoiceId,
      p_operation: operation,
      p_text: text,
      p_review_date: operation === "hold" ? parsed.data.reviewDate ?? null : null,
    });
    if (error?.code === "P1802") {
      return { ok: false, message: "Hold status changed. Refresh and try again." } as const;
    }
    if (error) return { ok: false, message: "Could not save collection details." } as const;
  } catch {
    return { ok: false, message: "Could not save collection details." } as const;
  }

  revalidatePath(`/${workspaceId}/invoices/${invoiceId}`);
  if (operation !== "note") {
    revalidatePath(`/${workspaceId}/collections`);
    revalidatePath(`/${workspaceId}/actions`);
  }
  return { ok: true } as const;
}

import type { SupabaseClient } from "@supabase/supabase-js";

export type CollectionHoldStatus = "held" | "clear" | "unavailable";

export async function getCollectionHoldStatus(
  supabase: SupabaseClient,
  workspaceId: string,
  invoiceId: string,
): Promise<CollectionHoldStatus> {
  try {
    const { data, error } = await supabase.rpc("invoice_collection_is_held", {
      p_workspace_id: workspaceId,
      p_invoice_id: invoiceId,
    });
    if (!error && typeof data === "boolean") return data ? "held" : "clear";
  } catch {
    // Treat transport failures and invalid responses as unavailable.
  }
  return "unavailable";
}

export async function getVisibleCollectionHoldStatuses(
  supabase: SupabaseClient,
  workspaceId: string,
  invoiceIds: string[],
): Promise<Record<string, CollectionHoldStatus>> {
  return Object.fromEntries(await Promise.all(invoiceIds.map(async (id) =>
    [id, await getCollectionHoldStatus(supabase, workspaceId, id)] as const
  )));
}

export function collectionHoldLabel(status: CollectionHoldStatus | undefined) {
  return status === "held" ? "Collection hold" : "Hold status unavailable";
}

export const collectionHoldMessage = "This invoice is on collection hold.";
export const collectionHoldUnavailableMessage = "Collection hold status is unavailable. Please try again.";

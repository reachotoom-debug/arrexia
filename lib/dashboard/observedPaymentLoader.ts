import { readAllPages } from "@/lib/db/readAllPages";
import type { supabaseServer } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof supabaseServer>>;

export async function loadObservedPaymentRows(
  supabase: Supabase,
  workspaceId: string,
  invoiceIds?: readonly string[],
  readPages = readAllPages,
) {
  const readBatch = (ids?: readonly string[]) => readPages((from, to) => {
    const query = supabase.from("payments_view")
      .select("invoice_id, amount, net_amount, payment_date, created_at, status, currency")
      .eq("workspace_id", workspaceId).is("archived_at", null);
    if (ids) query.in("invoice_id", ids);
    return query.order("id", { ascending: true }).range(from, to);
  });
  if (!invoiceIds) return (await readBatch()).data;

  // Batch invoice IDs to keep the request URL bounded and include historical
  // payments associated through the invoice even if their client_id is absent.
  const rows = [];
  for (let start = 0; start < invoiceIds.length; start += 100) {
    const { data } = await readBatch(invoiceIds.slice(start, start + 100));
    rows.push(...data);
  }
  return rows;
}

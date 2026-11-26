import type { SupabaseClient } from "@supabase/supabase-js";
import { readCollectionPopulation } from "@/lib/collections/readCollectionPopulation";
import { mapSupabaseReminderRulesToCandidates } from "@/lib/reminders/getEligibleReminders";
import { buildRecentCollectionContactPage, selectRecentCollectionContactPage } from "./recentCollectionContacts";

/** Authenticated workspace reads, bounded delivery-log input and no writes. */
export async function loadRecentCollectionContacts(supabase: Pick<SupabaseClient, "from">,
  input: Omit<Parameters<typeof buildRecentCollectionContactPage>[0], "rules" | "invoiceDeliveryRows">) {
  const selected = selectRecentCollectionContactPage(input);
  if (selected.contacts.length === 0) return selected;
  const ids = selected.contacts.map(contact => contact.id);
  const [rulesResult, deliveryResult] = await Promise.all([
    readCollectionPopulation((from, to) => supabase.from("reminder_rules")
      .select("id, name, trigger_type, offset_days, for_status, is_enabled, template_id, sort_order, created_at, reminder_templates(id, workspace_id, is_enabled)", { count: "exact" })
      .eq("workspace_id", input.workspaceId).eq("is_enabled", true).order("id", { ascending: true }).range(from, to)),
    readCollectionPopulation((from, to) => supabase.from("invoice_delivery_logs")
      .select("id, invoice_id, status, created_at", { count: "exact" }).eq("workspace_id", input.workspaceId)
      .eq("status", "sent").in("invoice_id", ids).order("id", { ascending: true }).range(from, to)),
  ]);
  return buildRecentCollectionContactPage({ ...input,
    rules: mapSupabaseReminderRulesToCandidates(rulesResult.data), invoiceDeliveryRows: deliveryResult.data });
}

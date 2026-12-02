import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("terms migration changes only the reviewed insert and keeps the supplied date and currency expressions", () => {
  const prior = readFileSync("supabase/migrations/20261015120000_invoice_import_stored_totals_consistency.sql", "utf8").replace(/\r\n/g, "\n");
  const migration = readFileSync("supabase/migrations/20261202090000_invoice_import_snapshot_client_terms.sql", "utf8").replace(/\r\n/g, "\n");
  const original = migration.split("$original$")[1];
  const revised = migration.split("$revised$")[1];
  assert.equal(prior.split(original).length, 2);
  const currency = original.split("\n").find((line) => line.includes("v_default_currency"));
  assert.ok(currency && revised.includes(currency));
  assert.match(revised, /c\.id = v_client_id AND c\.workspace_id = p_workspace_id/);
  assert.match(revised, /days = \(v_row->>'due_date'\)::date - \(v_row->>'issue_date'\)::date/);
  assert.match(migration, /execute replace\(definition, original_insert, revised_insert\)/);
  assert.doesNotMatch(migration, /UPDATE public\.invoices/i);
});

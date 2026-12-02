import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { paymentSettingsSchema, workspaceProfileSchema } from "@/lib/schemas/settings";
import { WORKSPACE_COUNTRY_SELECT_OPTIONS, WORKSPACE_TIMEZONE_SELECT_ORDER } from "@/app/[workspaceId]/settings/_lib/workspaceLocationOptions";

test("workspace settings accept Nigeria, Lagos, NGN and retained valid currencies", () => {
  assert.ok(WORKSPACE_COUNTRY_SELECT_OPTIONS.some(({ value }) => value === "Nigeria"));
  assert.ok(WORKSPACE_TIMEZONE_SELECT_ORDER.includes("Africa/Lagos"));
  assert.ok(workspaceProfileSchema.safeParse({ name: "Northbeam", country: "Nigeria", timezone: "Africa/Lagos" }).success);
  assert.equal(workspaceProfileSchema.safeParse({ name: "Northbeam", timezone: "Africa/Not_A_Zone" }).success, false);
  for (const code of ["NGN", "KES", "USD"]) {
    assert.equal(paymentSettingsSchema.parse({ defaultCurrency: code }).defaultCurrency, code);
  }
  for (const code of [null, "", "ZZZ"]) {
    assert.equal(paymentSettingsSchema.safeParse({ defaultCurrency: code }).success, false);
  }
  const form = readFileSync("app/[workspaceId]/settings/_components/BrandingInvoiceSettingsForm.tsx", "utf8");
  assert.match(form, /defaultCurrency: savedCurrency/);
  assert.match(form, /value: savedCurrency, label:/);
});

test("saving unrelated branding fields retains an existing non-default currency", () => {
  const parsed = paymentSettingsSchema.parse({
    defaultCurrency: "KES",
    workspaceDisplayName: "Updated workspace display name",
  });
  assert.equal(parsed.defaultCurrency, "KES");
  assert.equal(parsed.workspaceDisplayName, "Updated workspace display name");
});

test("bank settings allow blank and checksum-valid IBANs and reject the reported invalid value", () => {
  const valid = (paymentBankIban: string) =>
    paymentSettingsSchema.safeParse({ defaultCurrency: "NGN", paymentBankIban }).success;
  assert.equal(valid(""), true);
  assert.equal(valid("gb82 WEST 1234 5698 7654 32"), true);
  assert.equal(valid("GB81 WEST 1234 5698 7654 32"), false);
  assert.equal(valid("GB00TEST12345678901234"), false);
  assert.equal(valid("GB82-WEST-1234-5698-7654-32"), false);
});

test("invoice timeline uses recorded delivery events and the form exposes word-month dates", () => {
  const page = readFileSync("app/[workspaceId]/invoices/[invoiceId]/page.tsx", "utf8");
  const form = readFileSync("app/[workspaceId]/invoices/_components/InvoiceForm.tsx", "utf8");
  assert.match(page, /event: "Invoice recorded",\s+date: invoice\.created_at/);
  assert.match(page, /deliveryHistory\.filter\(\(log\) => log\.status === "sent"\)/);
  assert.doesNotMatch(page, /date: invoice\.updated_at \|\| invoice\.created_at/);
  assert.match(form, /dateTime=\{issueDate\}>\{formatDateOnlyField\(issueDate\)\}/);
  assert.match(form, /dateTime=\{dueDate\}>\{formatDateOnlyField\(dueDate\)\}/);
});

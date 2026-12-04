import assert from "node:assert/strict";
import Module from "node:module";
import { test } from "node:test";

test("payment settings save validates submitted IBANs and preserves omitted bank details", async () => {
  const payloads: Record<string, unknown>[] = [];
  let authorized = true;
  const runtime = Module as typeof Module & { _load: (...args: unknown[]) => unknown };
  const original = runtime._load;
  runtime._load = function (request, ...args) {
    if (request === "@/lib/auth/server") {
      return { requireWorkspace: async (workspaceId: string) => {
        assert.equal(workspaceId, "fixture-workspace");
        if (!authorized) throw new Error("Access denied");
      } };
    }
    if (request === "@/lib/supabase/server") {
      return { supabaseServer: async () => ({
        from: (table: string) => {
          assert.equal(table, "settings");
          return { upsert: async (payload: Record<string, unknown>) => {
            payloads.push(payload);
            return { error: null };
          } };
        },
      }) };
    }
    if (request === "next/cache") return { revalidatePath: () => {} };
    return original.call(this, request, ...args);
  };
  let save: typeof import("@/app/[workspaceId]/settings/actions").savePaymentSettings;
  try {
    save = (await import("@/app/[workspaceId]/settings/actions")).savePaymentSettings;
  } finally {
    runtime._load = original;
  }
  const submit = (values: Record<string, unknown>) =>
    save("fixture-workspace", { defaultCurrency: "USD", ...values });

  const invalid = await submit({ paymentBankIban: "GB00TEST12345678901234" });
  assert.equal(invalid.success, false);
  assert.deepEqual(invalid.fieldErrors?.paymentBankIban, ["Check the IBAN format and check digits"]);
  assert.equal(payloads.length, 0);

  // A patch that omits bank details must leave every stored value, even a legacy invalid IBAN, alone.
  assert.equal((await submit({ invoiceThankYouNote: "Synthetic note" })).success, true);
  assert.equal(Object.hasOwn(payloads[0], "payment_bank_iban"), false);
  assert.equal(Object.hasOwn(payloads[0], "payment_bank_account_number"), false);

  const iban = "gb82 WEST 1234 5698 7654 32";
  const account = " 001-002 003 ";
  assert.equal((await submit({
    paymentBankIban: iban,
    paymentBankAccountNumber: account,
    paymentBankSwift: "DEUTDEFF",
    paymentStripeDescriptor: "Synthetic statement",
  })).success, true);
  assert.equal(payloads[1].payment_bank_iban, iban);
  assert.equal(payloads[1].payment_bank_account_number, account);
  assert.equal(payloads[1].payment_bank_swift, "DEUTDEFF");
  assert.equal(payloads[1].payment_stripe_descriptor, "Synthetic statement");
  assert.equal((await submit({ paymentBankIban: " ", paymentBankAccountNumber: "" })).success, true);
  assert.equal(payloads[2].payment_bank_iban, null);
  assert.equal(payloads[2].payment_bank_account_number, null);

  authorized = false;
  assert.equal((await submit({ paymentBankIban: iban })).success, false);
  assert.equal(payloads.length, 3);
});

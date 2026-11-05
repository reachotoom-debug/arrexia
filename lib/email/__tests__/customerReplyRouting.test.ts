import "@/lib/test/nodeTestSetup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveCustomerReplyTo } from "../customerReply.server";

const first = "00000000-0000-0000-0000-000000000001";
const second = "00000000-0000-0000-0000-000000000002";
function fixture(addresses: Record<string, string | null>) {
  const calls: unknown[] = [];
  return { calls, admin: { rpc: async (name: string, input: { p_workspace: string }) => {
    calls.push({ name, ...input });
    return { data: { workspace_id: input.p_workspace, address: addresses[input.p_workspace] }, error: null };
  } } };
}
test("verified destinations are scoped per workspace for invoice and reminder", async () => {
  const f = fixture({ [first]: "one@example.test", [second]: "two@example.test" });
  for (const category of ["invoice", "reminder"] as const) {
    assert.equal(await resolveCustomerReplyTo(first, category, f.admin as never), "one@example.test");
    assert.equal(await resolveCustomerReplyTo(second, category, f.admin as never), "two@example.test");
  }
  assert.deepEqual(f.calls[0], { name: "rpc_customer_reply_address", p_workspace: first });
});
test("only an explicit missing active address uses the existing category fallback", async () => {
  const f = fixture({ [first]: null });
  assert.equal(await resolveCustomerReplyTo(first, "invoice", f.admin as never), "billing@arrexia.app");
  assert.equal(await resolveCustomerReplyTo(first, "reminder", f.admin as never), "collections@arrexia.app");
});
test("lookup errors, malformed and cross-workspace results fail closed", async () => {
  for (const result of [{ error: { message: "PRIVATE" }, data: null }, { error: null, data: null },
    { error: null, data: { workspace_id: second, address: "two@example.test" } },
    { error: null, data: { workspace_id: first, pending: { address: "pending@example.test" } } },
    { error: null, data: { workspace_id: first, address: "bad\r\nBcc:x@example.test" } }]) {
    await assert.rejects(resolveCustomerReplyTo(first, "invoice", { rpc: async () => result } as never), error => error instanceof Error && !error.message.includes("PRIVATE"));
  }
});

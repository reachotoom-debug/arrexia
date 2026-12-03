const { test } = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./feedback-presentation-fixtures.cjs");

const workspace = "20000000-0000-4000-8000-000000000001";
const one = "30000000-0000-4000-8000-000000000001";
const two = "30000000-0000-4000-8000-000000000002";
const { readCommitmentSummaries, readCommitmentHistory } = load("lib/collections/paymentCommitments.ts");

test("one scoped read preserves explicit emptiness and fails closed on missing or malformed rows", async () => {
  let calls = 0;
  const client = { rpc: async (name, args) => {
    calls++;
    assert.equal(name, "read_invoice_payment_commitments");
    assert.equal(args.p_workspace_id, workspace);
    assert.deepEqual(Array.from(args.p_invoice_ids), [one, two]);
    return { data: { [one]: { state: "none" } } };
  }};
  const result = await readCommitmentSummaries(client, workspace, [one, two, one]);
  assert.equal(result[one].state, "none");
  assert.equal(result[two].state, "unavailable");
  assert.equal(calls, 1);
  assert.equal((await readCommitmentSummaries({ rpc: () => { throw Error("offline"); } }, workspace, [one]))[one].state, "unavailable");
  assert.equal((await readCommitmentSummaries({ rpc: async () => ({ data: { [one]: { state:"fulfilled" } } }) }, workspace, [one]))[one].state, "unavailable");
});

test("history uses a bounded cursor and distinguishes absence from errors", async () => {
  const events = Array.from({ length:21 }, (_, offset) => ({
    sequence: 30-offset, commitmentId:one, termsVersion:1, operation:"record", actorId:two,
    occurredAt:"2026-12-03T01:00:00+00:00", date:"2026-12-10", amount:"23", currency:"USD",
    reason:null, paymentId:null, paymentDate:null, attributed:null,
  }));
  const result = await readCommitmentHistory({ rpc: async (name,args) => {
    assert.equal(name,"read_invoice_payment_commitment_history");
    assert.equal(args.p_before,31);
    return {data:events};
  } },workspace,one,31);
  assert.equal(result.events.length,20);
  assert.equal(result.next,11);
  assert.equal((await readCommitmentHistory({rpc:async()=>({data:[]})},workspace,one,null)).events.length,0);
  assert.equal(await readCommitmentHistory({rpc:async()=>({error:true})},workspace,one,null),null);
});

test("server action confirms explicit terms and prevents members from reaching the mutation", async () => {
  let role = "member";
  let calls = 0;
  const paths = [];
  const { savePaymentCommitment } = load("app/[workspaceId]/invoices/[invoiceId]/paymentCommitmentActions.ts", {
    "next/cache":{revalidatePath:path=>paths.push(path)},
    "@/lib/auth/server":{requireWorkspace:async() => ({membership:{role}})},
    "@/lib/supabase/server":{supabaseServer:async() => ({rpc:async(name,args) => {
      calls++;
      assert.equal(name,"manage_invoice_payment_commitment");
      assert.equal(args.p_expected_sequence,0);
      assert.equal(args.p_input.amount,"123.003");
      assert.equal(args.p_input.confirmed,true);
      return {error:null};
    }})},
  });
  const form = new FormData();
  for (const [key,value] of Object.entries({ operation:"record",amount:"123.003",date:"2026-12-10" })) form.set(key,value);
  assert.match(await savePaymentCommitment(workspace,one,0,"",form),/confirmations/);
  form.set("confirmed","on");
  assert.match(await savePaymentCommitment(workspace,one,0,"",form),/owner or admin/);
  assert.equal(calls,0);
  role="admin";
  assert.equal(await savePaymentCommitment(workspace,one,0,"",form),"Commitment updated.");
  assert.equal(calls,1);
  assert.deepEqual(paths,[`/${workspace}/invoices/${one}`,`/${workspace}/actions`]);
});

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./feedback-presentation-fixtures.cjs');

test('approved topics require confirmation and reject private fields', () => {
  const { approvedDisputeSchema } = load('lib/ai/approvedDispute.ts');
  const approved = { topic: 'billing_question', confirmed: true };
  assert.equal(approvedDisputeSchema.safeParse(approved).success, true);
  for (const input of [{ ...approved, confirmed: false }, { ...approved, note: 'private' }, { ...approved, topic: 'resolved' }]) {
    assert.equal(approvedDisputeSchema.safeParse(input).success, false);
  }
});

test('a full final page is unavailable when completeness cannot be established', async () => {
  const { createHistoryPageReader } = load('lib/dashboard/loadCustomerPaymentHistory.ts');
  const read = createHistoryPageReader({ requests: 2, rows: 2, pageSize: 1 });
  let calls = 0;
  await assert.rejects(read(async () => {
    calls++;
    return { data: [{ id: calls }], error: null };
  }), /budget/i);
  assert.equal(calls, 2);
});

const { loadCustomerPaymentHistory, createHistoryPageReader } = load('lib/dashboard/loadCustomerPaymentHistory.ts');
const scope = { workspaceId: 'workspace', clientId: 'customer', currency: 'GBP', businessDate: '2026-12-02' };
const invoice = (id, overrides) => ({
  id, workspace_id: scope.workspaceId, client_id: scope.clientId, currency: 'GBP',
  total: 100, outstanding: 0, base_status: 'paid', archived_at: null,
  issue_date: '2026-08-01', due_date: '2026-09-01', ...overrides,
});
const payment = (invoice_id, payment_date, amount, overrides) => ({
  invoice_id, payment_date, amount, net_amount: null, status: 'paid', currency: 'GBP', ...overrides,
});
const json = value => JSON.parse(JSON.stringify(value));

function fakeLedger(invoices, payments, failPayments = false) {
  const queries = [];
  return { queries, from: table => {
    const filters = {};
    const query = {
      select(columns) {
        assert.doesNotMatch(columns, /notes|reason|audit/i);
        return query;
      },
      eq(key, value) { filters[key] = value; return query; },
      is(key, value) { filters[key] = value; return query; },
      ilike(key, value) { filters[key] = value; return query; },
      in(key, value) { filters[key] = [...value]; return query; },
      not() { return query; },
      lte(key, value) { filters[key] = value; return query; },
      order(key) { assert.equal(key, 'id'); return query; },
      range(from, to) {
        queries.push({ table, filters, from, to });
        assert.equal(filters.workspace_id, scope.workspaceId);
        assert.equal(filters.archived_at, null);
        if (table === 'invoices_view') {
          assert.equal(filters.client_id, scope.clientId);
          assert.equal(filters.currency, scope.currency);
          return Promise.resolve({ data: invoices.slice(from, to + 1), error: null });
        }
        assert.equal(table, 'payments_view');
        assert.equal(filters.payment_date, undefined);
        return Promise.resolve(failPayments
          ? { data: null, error: { message: 'private fixture error' } }
          : { data: payments.filter(row => filters.invoice_id.includes(row.invoice_id)).slice(from, to + 1), error: null });
      },
    };
    return query;
  } };
}

test('history uses one scoped cohort and reconstructs full payment before filtering by date', async () => {
  const invoices = [
    invoice('start'), invoice('end', { issue_date: '2026-11-01', due_date: '2026-12-01' }),
    invoice('before'), invoice('after'), invoice('reversed'), invoice('ambiguous'),
    invoice('unsubstantiated'), invoice('other-client', { client_id: 'other' }),
    invoice('other-workspace', { workspace_id: 'other' }), invoice('other-currency', { currency: 'USD' }),
  ];
  const payments = [
    payment('start', '2026-08-15', 40), payment('start', '2026-09-04', 60),
    payment('end', '2026-12-02', 100), payment('before', '2026-09-03', 100),
    payment('after', '2026-12-03', 100), payment('reversed', '2026-10-01', 100),
    payment('reversed', '2026-10-02', -10), payment('ambiguous', '2026-10-01', 100, { currency: 'USD' }),
  ];
  const ledger = fakeLedger(invoices, payments);
  assert.deepEqual(json(await loadCustomerPaymentHistory(ledger, scope)), {
    state: 'ready', start: '2026-09-04', end: '2026-12-02', currency: 'GBP',
    count: 2, medianDaysToPay: 32.5, latestFullPaymentDate: '2026-12-02',
  });
  assert.ok(ledger.queries[1].filters.invoice_id.every(id => !id.startsWith('other')));
});

test('complete empty history, missing currency, failed payment read and row cap have distinct outcomes', async () => {
  assert.deepEqual(json(await loadCustomerPaymentHistory(fakeLedger([], []), scope)), {
    state: 'empty', start: '2026-09-04', end: '2026-12-02',
  });
  const unread = fakeLedger([], []);
  assert.equal((await loadCustomerPaymentHistory(unread, { ...scope, currency: null })).state, 'unavailable');
  assert.equal(unread.queries.length, 0);
  assert.equal((await loadCustomerPaymentHistory(fakeLedger([invoice('1')], [], true), scope)).state, 'unavailable');
  const capped = fakeLedger(Array.from({ length: 2000 }, (_, index) => invoice(String(index))), []);
  assert.equal((await loadCustomerPaymentHistory(capped, scope)).state, 'unavailable');
  assert.equal(capped.queries.length, 20);
  assert.ok(capped.queries.every(({ from, to }) => to - from + 1 === 100));
});

test('request budget is shared across separate payment batches', async () => {
  const read = createHistoryPageReader({ requests: 2, rows: 100, pageSize: 10 });
  const empty = async () => ({ data: [], error: null });
  await read(empty);
  await read(empty);
  await assert.rejects(read(empty), /budget/i);
  const ledger = fakeLedger(Array.from({ length: 1300 }, (_, index) => invoice(String(index))), []);
  assert.equal((await loadCustomerPaymentHistory(ledger, scope)).state, 'unavailable');
  assert.equal(ledger.queries.filter(query => query.table === 'invoices_view').length, 14);
  assert.equal(ledger.queries.filter(query => query.table === 'payments_view').length, 10);
});

test('changing approved topic invalidates pending drafts and requires new confirmation', async () => {
  const React = require('react');
  const state = [];
  let hook = 0;
  let finishGeneration;
  const { AiCollectionAssistDialog } = load('components/collections/AiCollectionAssistDialog.tsx', {
    react: {
      ...React,
      useState(initial) {
        const index = hook++;
        if (index >= state.length) state.push(typeof initial === 'function' ? initial() : initial);
        return [state[index], value => { state[index] = value; }];
      },
      useEffect() {},
      useTransition: () => [false, callback => callback()],
    },
    '@/app/[workspaceId]/actions/generateCollectionMessage': {
      generateCollectionMessageAction: request => {
        assert.deepEqual(json(request.approvedDispute), { topic: 'billing_question', confirmed: true });
        return new Promise(resolve => { finishGeneration = resolve; });
      },
    },
    '@/app/[workspaceId]/collections/privateCollectionActions': {
      prepareCollectionWhatsApp: () => assert.fail('Unexpected WhatsApp action'),
    },
  });
  const render = () => {
    hook = 0;
    const dialog = AiCollectionAssistDialog({ workspaceId: 'w', invoiceId: 'i', canApproveFinalNotice: true });
    return dialog.type(dialog.props);
  };
  function find(node, matches) {
    if (Array.isArray(node)) return node.map(child => find(child, matches)).find(Boolean);
    if (!React.isValidElement(node)) return undefined;
    return matches(node) ? node : find(node.props.children, matches);
  }
  const topic = tree => find(tree, node => node.type === 'select');
  const checkbox = tree => find(tree, node => node.type === 'input' && node.props.type === 'checkbox');
  const generate = tree => find(tree, node => node.props.children === 'Generate' && node.props.onClick);
  topic(render()).props.onChange({ currentTarget: { value: 'billing_question' } });
  assert.equal(generate(render()).props.disabled, true);
  checkbox(render()).props.onChange({ currentTarget: { checked: true } });
  const pending = generate(render()).props.onClick();
  topic(render()).props.onChange({ currentTarget: { value: 'supporting_documents' } });
  finishGeneration({ ok: true, message: 'Stale message', paymentHistory: { state: 'unavailable' } });
  await pending;
  const tree = render();
  assert.equal(checkbox(tree).props.checked, false);
  assert.equal(generate(tree).props.disabled, true);
  assert.equal(find(tree, node => node.type === 'textarea'), undefined);
});

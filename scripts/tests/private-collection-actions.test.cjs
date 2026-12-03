const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

const workspaceId = '00000000-0000-4000-8000-000000000001';
const invoiceId = '00000000-0000-4000-8000-000000000002';
const secret = 'PRIVATECOLLECTION18ZXQ947';

function load(path, mocks = {}) {
  const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  new Function('require', 'exports', outputText)(
    (name) => Object.hasOwn(mocks, name) ? mocks[name] : require(name),
    exports,
  );
  return exports;
}

const holdModule = load('lib/collections/holdStatus.ts');
const messageFormat = load('lib/collections/collectionMessageFormat.ts', {
  '@/lib/reminders/ruleTrigger': load('lib/reminders/ruleTrigger.ts'),
});
const finalNoticeInputs = load('lib/ai/finalNoticeInputs.ts', {
  '@/lib/collections/collectionMessageFormat': messageFormat,
});
const finalNoticeDependencies = {
  '@/lib/ai/finalNoticeInputs': finalNoticeInputs,
  '@/lib/ai/validateCollectionMessageOutput': { COLLECTION_MESSAGE_MAX_LENGTH: 1200 },
  '@/lib/ai/approvedDispute': load('lib/ai/approvedDispute.ts', {
    '@/lib/collections/collectionMessageFormat': messageFormat,
  }),
  '@/lib/dashboard/loadCustomerPaymentHistory': {
    loadCustomerPaymentHistory: async () => ({ state: 'unavailable' }),
  },
};

test('visible collection statuses preserve the invoice row and fail closed by invoice', async () => {
  const ids = ['held', 'clear', 'unavailable'];
  const supabase = { rpc: async (_name, args) => {
    assert.equal(args.p_workspace_id, workspaceId);
    if (args.p_invoice_id === 'unavailable') throw new Error('fixture transport error');
    return { data: args.p_invoice_id === 'held' };
  } };
  const statuses = await holdModule.getVisibleCollectionHoldStatuses(supabase, workspaceId, ids);
  assert.deepEqual(statuses, { held: 'held', clear: 'clear', unavailable: 'unavailable' });
  assert.equal(holdModule.collectionHoldLabel(statuses.held), 'Collection hold');
  assert.equal(holdModule.collectionHoldLabel(statuses.unavailable), 'Hold status unavailable');
});

for (const failure of ['held', 'database error', 'invalid response', 'transport error']) {
  test(`AI and stale WhatsApp actions stop on ${failure}`, async () => {
    const supabase = { rpc: async (name, args) => {
      assert.equal(name, 'invoice_collection_is_held');
      assert.deepEqual(args, { p_workspace_id: workspaceId, p_invoice_id: invoiceId });
      if (failure === 'transport error') throw new Error('network');
      if (failure === 'database error') return { error: { message: secret }, data: false };
      return { data: failure === 'held' ? true : null };
    } };
    const unexpected = () => assert.fail('A blocked action reached preparation or an external provider');
    const mocks = {
      ...finalNoticeDependencies,
      '@/lib/auth/server': { requireWorkspace: async () => ({ membership: { role: 'member' } }) },
      '@/lib/supabase/server': { supabaseServer: async () => supabase },
      '@/lib/collections/holdStatus': holdModule,
      '@/lib/invoices/ensurePublicAccessToken': { ensurePublicInvoiceUrl: unexpected },
      '@/lib/whatsapp/buildCollectionWhatsAppMessage': { buildCollectionWhatsAppMessage: unexpected },
      '@/lib/whatsapp/buildWhatsAppClickToChatUrl': { buildWhatsAppClickToChatUrl: unexpected },
      '@/lib/ai/generateCollectionMessage': { generateCollectionMessage: unexpected },
      '@/lib/ai/loadAuthoritativeCollectionContext': { loadAuthoritativeCollectionContext: unexpected },
      '@/lib/ai/types': { COLLECTION_MESSAGE_TONES: ['friendly'] },
      '@/lib/billing/entitlementGuard': { reserveAiGenerationSlot: unexpected },
      '@/lib/billing/entitlementErrors': { EntitlementError: class extends Error {} },
      'next/cache': { revalidatePath: unexpected },
    };

    const { generateCollectionMessageAction } = load('app/[workspaceId]/actions/generateCollectionMessage.ts', mocks);
    const { prepareCollectionWhatsApp } = load('app/[workspaceId]/collections/privateCollectionActions.ts', mocks);
    const ai = await generateCollectionMessageAction({ workspaceId, invoiceId, tone: 'friendly' });
    assert.equal(ai.ok, false);
    assert.doesNotMatch(ai.userMessage, new RegExp(secret));
    for (const draft of ['Previously generated', { publicInvoiceUrl: 'https://example.invalid/i/token' }]) {
      assert.deepEqual(await prepareCollectionWhatsApp(workspaceId, invoiceId, '+15551234567', null, draft), {
        status: failure === 'held' ? 'held' : 'unavailable',
        url: null,
      });
    }
  });
}

test('AI rechecks immediately before generation and only forwards customer-safe facts', async () => {
  const facts = { invoiceNumber: 'INV-1' };
  const publicInvoiceUrl = 'https://example.invalid/i/token';
  for (const heldAfterLoad of [true, false]) {
    let queries = 0;
    let generated = 0;
    let released = 0;
    const reservation = { resource: 'ai', reservationId: 'fixture' };
    const { generateCollectionMessageAction } = load('app/[workspaceId]/actions/generateCollectionMessage.ts', {
      ...finalNoticeDependencies,
      '@/lib/auth/server': { requireWorkspace: async () => ({ membership: { role: 'member' } }) },
      '@/lib/supabase/server': { supabaseServer: async () => ({
        rpc: async (name) => {
          assert.equal(name, 'invoice_collection_is_held');
          return { data: ++queries === 2 && heldAfterLoad, privateNote: secret };
        },
      }) },
      '@/lib/collections/holdStatus': holdModule,
      '@/lib/invoices/ensurePublicAccessToken': { ensurePublicInvoiceUrl: async () => publicInvoiceUrl },
      '@/lib/ai/generateCollectionMessage': { generateCollectionMessage: async (request) => {
        ++generated;
        assert.deepEqual(request, { facts, tone: 'friendly', publicInvoiceUrl });
        return { ok: true, message: 'Customer-facing draft' };
      } },
      '@/lib/ai/loadAuthoritativeCollectionContext': { loadAuthoritativeCollectionContext: async () => ({ ok: true, facts }) },
      '@/lib/ai/types': { COLLECTION_MESSAGE_TONES: ['friendly'] },
      '@/lib/billing/entitlementGuard': {
        reserveAiGenerationSlot: async () => reservation,
        releaseTrialUsageReservation: async () => { ++released; },
        finalizeTrialUsageReservation: async () => {},
      },
      '@/lib/billing/entitlementErrors': { EntitlementError: class extends Error {} },
    });
    const result = await generateCollectionMessageAction({ workspaceId, invoiceId, tone: 'friendly' });
    assert.equal(result.ok, !heldAfterLoad);
    assert.equal(queries, heldAfterLoad ? 2 : 3);
    assert.equal(released, Number(heldAfterLoad));
    assert.equal(generated, Number(!heldAfterLoad));
  }
});

test('Final Notice action authorizes approved inputs and adds them only after generation', async () => {
  const facts = { invoiceNumber: 'INV-1' };
  const draft = `Due date: Nov 30, 2026\n\n${messageFormat.COLLECTION_MESSAGE_ALREADY_PAID_DISCLAIMER}`;
  const approvedFinalNotice = { requestedPaymentDate: '2026-12-02', nextStep: 'manual_follow_up', confirmed: true };
  for (const [role, approval, expectedCode, holdAfterLoad = false, tone = 'final_notice'] of [
    ['owner', approvedFinalNotice, null],
    ['admin', approvedFinalNotice, null],
    ['member', undefined, null],
    ['member', approvedFinalNotice, 'forbidden'],
    ['admin', { ...approvedFinalNotice, requestedPaymentDate: '2026-12-01' }, 'validation'],
    ['owner', { ...approvedFinalNotice, confirmed: false }, 'validation'],
    ['owner', { ...approvedFinalNotice, nextStep: 'charge_fee' }, 'validation'],
    ['owner', approvedFinalNotice, 'validation', false, 'firm'],
    ['owner', approvedFinalNotice, 'collection_hold', true],
  ]) {
    let generations = 0;
    let holdChecks = 0;
    let released = 0;
    const { generateCollectionMessageAction } = load('app/[workspaceId]/actions/generateCollectionMessage.ts', {
      ...finalNoticeDependencies,
      '@/lib/auth/server': { requireWorkspace: async (id) => {
        assert.equal(id, workspaceId);
        return { membership: { role } };
      } },
      '@/lib/supabase/server': { supabaseServer: async () => ({
        rpc: async (_name, args) => {
          assert.deepEqual(args, { p_workspace_id: workspaceId, p_invoice_id: invoiceId });
          return { data: ++holdChecks === 2 && holdAfterLoad };
        },
      }) },
      '@/lib/collections/holdStatus': holdModule,
      '@/lib/invoices/ensurePublicAccessToken': { ensurePublicInvoiceUrl: async () => null },
      '@/lib/ai/generateCollectionMessage': { generateCollectionMessage: async (request) => {
        generations++;
        assert.deepEqual(request, { facts, tone: 'final_notice', publicInvoiceUrl: null });
        return { ok: true, message: draft };
      } },
      '@/lib/ai/loadAuthoritativeCollectionContext': {
        loadAuthoritativeCollectionContext: async () => ({ ok: true, facts, evaluationDate: '2026-12-02' }),
      },
      '@/lib/ai/types': { COLLECTION_MESSAGE_TONES: ['final_notice', 'firm'] },
      '@/lib/billing/entitlementGuard': {
        reserveAiGenerationSlot: async () => ({ resource: 'ai', reservationId: 'fixture' }),
        releaseTrialUsageReservation: async () => { released++; },
        finalizeTrialUsageReservation: async () => {},
      },
      '@/lib/billing/entitlementErrors': { EntitlementError: class extends Error {} },
    });
    const result = await generateCollectionMessageAction({
      workspaceId, invoiceId, tone, approvedFinalNotice: approval,
    });
    assert.equal(generations, Number(expectedCode === null));
    if (expectedCode) {
      assert.equal(result.code, expectedCode);
      assert.equal(released, Number(holdChecks > 0));
    } else if (approval) {
      assert.equal(holdChecks, 3);
      assert.match(result.message, /Due date: Nov 30, 2026[\s\S]*Requested payment date: 2 December 2026\./);
    } else {
      assert.equal(result.message, draft);
    }
  }
});

test('approved dispute stays outside provider input and a late hold discards the draft', async () => {
  const facts = { invoiceNumber: 'INV-1' };
  const draft = `Due date: Nov 30, 2026\n\n${messageFormat.COLLECTION_MESSAGE_ALREADY_PAID_DISCLAIMER}`;
  const approved = { topic: 'billing_question', confirmed: true };
  const sentence = finalNoticeDependencies['@/lib/ai/approvedDispute'].disputeTopics.billing_question.sentence;
  for (const scenario of [
    { role: 'owner', approval: approved, success: true },
    { role: 'admin', approval: approved, success: true },
    { role: 'member', approval: approved, error: 'forbidden' },
    { role: 'admin', approval: { ...approved, confirmed: false }, error: 'validation' },
    { role: 'owner', approval: { ...approved, note: secret }, error: 'validation' },
    { role: 'owner', approval: approved, lateHold: true, error: 'collection_hold' },
    { role: 'owner', approval: approved, lateHold: null, error: 'collection_hold' },
    { role: 'owner', approval: approved, providerDraft: `${sentence}\n${draft}`, error: 'unsafe_output' },
    { role: 'owner', approval: approved, providerDraft: `${'x'.repeat(1080)}\n${draft}`, error: 'unsafe_output' },
  ]) {
    let holds = 0, releases = 0, finalized = 0, providerCalls = 0;
    const customer = { clientId: 'customer-1', currency: 'GBP' };
    const paymentHistory = { state: 'unavailable' };
    const { generateCollectionMessageAction } = load('app/[workspaceId]/actions/generateCollectionMessage.ts', {
      ...finalNoticeDependencies,
      '@/lib/auth/server': { requireWorkspace: async () => ({ membership: { role: scenario.role } }) },
      '@/lib/supabase/server': { supabaseServer: async () => ({
        rpc: async (name) => {
          assert.equal(name, 'invoice_collection_is_held');
          return { data: ++holds === 3 && Object.hasOwn(scenario, 'lateHold') ? scenario.lateHold : false, reason: secret };
        },
      }) },
      '@/lib/collections/holdStatus': holdModule,
      '@/lib/invoices/ensurePublicAccessToken': { ensurePublicInvoiceUrl: async () => null },
      '@/lib/ai/generateCollectionMessage': { generateCollectionMessage: async (request) => {
        providerCalls++;
        assert.deepEqual(request, { facts, tone: 'friendly', publicInvoiceUrl: null });
        return { ok: true, message: scenario.providerDraft ?? draft };
      } },
      '@/lib/ai/loadAuthoritativeCollectionContext': {
        loadAuthoritativeCollectionContext: async () => ({ ok: true, facts, customer, evaluationDate: '2026-12-02' }),
      },
      '@/lib/dashboard/loadCustomerPaymentHistory': {
        loadCustomerPaymentHistory: async (_client, scope) => {
          assert.deepEqual(scope, { workspaceId, ...customer, businessDate: '2026-12-02' });
          return paymentHistory;
        },
      },
      '@/lib/ai/types': { COLLECTION_MESSAGE_TONES: ['friendly'] },
      '@/lib/billing/entitlementGuard': {
        reserveAiGenerationSlot: async () => ({ resource: 'ai', reservationId: 'fixture' }),
        releaseTrialUsageReservation: async () => { releases++; },
        finalizeTrialUsageReservation: async () => { finalized++; },
      },
      '@/lib/billing/entitlementErrors': { EntitlementError: class extends Error {} },
    });
    const result = await generateCollectionMessageAction({ workspaceId, invoiceId, tone: 'friendly', approvedDispute: scenario.approval });
    assert.doesNotMatch(JSON.stringify(result), new RegExp(secret));
    if (scenario.success) {
      assert.equal(result.ok, true);
      assert.deepEqual(result.paymentHistory, paymentHistory);
      assert.equal(result.message, draft.replace(messageFormat.COLLECTION_MESSAGE_ALREADY_PAID_DISCLAIMER,
        `${sentence}\n\n${messageFormat.COLLECTION_MESSAGE_ALREADY_PAID_DISCLAIMER}`));
      assert.equal(finalized, 1);
    } else {
      assert.equal(result.code, scenario.error);
      assert.equal(result.message, undefined);
      assert.equal(finalized, 0);
      assert.equal(releases, providerCalls);
    }
    if (['forbidden', 'validation'].includes(scenario.error)) assert.equal(providerCalls, 0);
  }
});

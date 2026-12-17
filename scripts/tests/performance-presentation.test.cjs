const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load, h, renderToStaticMarkup: render } = require('./feedback-presentation-fixtures.cjs');

const { getObservedSettlements, buildObservedPaymentSpeed } =
  load('app/[workspaceId]/dashboard/_utils/dashboardOverviewMetrics.ts');
const { buildSettlementSamples, estimatePaymentDate, projectWeeklyReceipts } =
  load('lib/dashboard/paymentProjection.ts');
const { ObservedPaymentSpeedTable, PaymentSpeedSummary } =
  load('app/[workspaceId]/dashboard/_components/ObservedPaymentSpeed.tsx');
const { WeeklyProjectedReceipts } = load('components/collections/PaymentProjectionDisplays.tsx');

const today = '2027-02-26';
const currency = 'USD';
const settled = Array.from({ length: 18 }, (_, index) => ({
  id: `settled-${index}`, workspaceId: 'w', clientId: index < 13 ? 'recent' : 'older',
  currency, issueDate: index < 13 ? '2027-01-01' : '2026-06-01',
  dueDate: index < 13 ? '2027-01-31' : '2026-07-01',
  totalAmount: 100, outstanding: 0, baseStatus: 'sent', clientIsActive: true,
}));
const payments = settled.map((invoice, index) => ({
  invoice_id: invoice.id, amount: 100, currency, status: 'paid',
  payment_date: index < 13 ? '2027-02-02' : '2026-07-03', created_at: today,
}));
const speed = buildObservedPaymentSpeed(settled, getObservedSettlements(settled, payments, today), currency, today);

async function projectionFixture() {
  const reasons = [
    ['insufficient', 50000, '2027-02-26', 'new'],
    ['expired', 40000, '2027-02-20', 'older'],
    ['outside', 30000, '2027-04-01', 'older'],
    ['reserved', 30000, '2027-02-26', 'older'],
    ['held', 25000, '2027-02-26', 'older'],
    ['needs-review', 20000, '2027-02-26', 'older'],
    ['missing-date', 5260, null, 'older'],
  ];
  const invoices = reasons.map(([id, outstanding, dueDate, clientId]) => ({
    ...settled[0], id, clientId, outstanding, totalAmount: outstanding,
    issueDate: '2027-01-01', dueDate,
  }));
  const commitments = Object.fromEntries(invoices.map(({ id }) => [id, { state: 'none' }]));
  commitments.reserved = { state: 'active', currency, date: '2027-04-01', amount: 30000, attributed: 0 };
  commitments['needs-review'] = { state: 'needs_review' };
  const samples = buildSettlementSamples(settled, payments, 'w', currency, today);
  const options = {
    invoices, commitments, samples, businessDate: today, currency,
    readHold: async id => id === 'held' ? 'held' : 'clear',
  };
  return { invoices, samples, options, projection: await projectWeeklyReceipts(options) };
}

test('speed summary and monthly table distinguish a completed zero sample', () => {
  assert.deepEqual([speed.summary.count, speed.summary.daysToPay, speed.summary.daysRelativeToDue], [13, 32, 2]);
  const summary = render(h(PaymentSpeedSummary, { row: speed.summary }));
  assert.match(summary, /Qualifying settlements<\/dt><dd[^>]+>13/);
  assert.match(summary, /Average days to pay<\/dt><dd[^>]+>32/);
  assert.match(summary, /2 days late/);
  const table = render(h(ObservedPaymentSpeedTable, { group: 'Month', rows: speed.monthly }));
  assert.match(table, /Both averages are unavailable for rows with no qualifying settlements/);
  const emptyRows = table.match(/<td[^>]*>0<\/td><td[^>]*>Unavailable<\/td><td[^>]*>Unavailable<\/td><\/tr>/g);
  assert.equal(emptyRows?.length, speed.monthly.filter(row => row.count === 0).length);
  assert.match(table, /<td[^>]*>13<\/td><td[^>]*>32<\/td><td[^>]*>2 days late<\/td>/);
});

test('the client disclosure counts only clients with qualifying settlements', () => {
  const { OwnerOverviewView } = load('app/[workspaceId]/dashboard/_components/OwnerOverviewView.tsx', {
    '@/components/dashboard/RevenueOverviewChart': { RevenueOverviewChart: () => null },
    '@/components/dashboard/StatusFunnelChart': { StatusFunnelChart: () => null },
  });
  const overview = paymentSpeed => render(h(OwnerOverviewView, { data: { ownerOverview: { paymentSpeed } } }));
  const empty = overview(buildObservedPaymentSpeed([], new Map(), currency, today));
  assert.match(empty, /Payment speed by client \(0 qualifying clients\)/);
  assert.doesNotMatch(empty, /0 days/);
  assert.match(overview(speed), /Payment speed by client \(1 qualifying client\)/);
});

test('zero allocations retain the full balance and breakdown, while failed reads stay unavailable', async () => {
  const { invoices, samples, options, projection } = await projectionFixture();
  const asOf = id => estimatePaymentDate(invoices.find(row => row.id === id), samples, today);
  assert.equal(asOf('insufficient').count, 0);
  assert.equal(asOf('expired').count, 5);
  assert.equal(asOf('expired').date, null);
  assert.equal(asOf('outside').date, '2027-04-03');
  assert.equal(asOf('reserved').date, '2027-02-28');
  assert.equal(projection.state, 'ready');
  assert.equal(projection.unprojected, 20026000);
  assert.ok(projection.weeks.every(week => week.total === 0));
  assert.equal(projection.exclusions.held, 1);
  assert.equal(projection.exclusions.needsReview, 1);
  const html = render(h(WeeklyProjectedReceipts, { projection, currency }));
  assert.match(html, /No receipts allocated to these weeks/);
  assert.match(html, /Unprojected eligible outstanding: USD 200,260\.00/);
  assert.match(html, /<details><summary[^>]+>Weekly breakdown/);
  const unavailable = await projectWeeklyReceipts({ ...options, readHold: async () => 'unavailable' });
  const failed = render(h(WeeklyProjectedReceipts, { projection: unavailable, currency }));
  assert.match(failed, /Unavailable/);
  assert.doesNotMatch(failed, /Unprojected eligible outstanding|No receipts allocated/);
  const allocated = await projectWeeklyReceipts({ ...options, readHold: async () => 'clear' });
  assert.equal(allocated.unprojected, 17526000);
  const populated = render(h(WeeklyProjectedReceipts, { projection: allocated, currency }));
  assert.match(populated, /<details open=""><summary[^>]+>Weekly breakdown/);
  assert.doesNotMatch(populated, /No receipts allocated/);
});

module.exports = { speed, projectionFixture };

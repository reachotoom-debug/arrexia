const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load, h, renderToStaticMarkup:render, fixtures, actionData } = require('./feedback-presentation-fixtures.cjs');
test('payment total can wrap without changing separate currency amounts', () => {
  const html = render(fixtures().totals);
  assert.match(html,/57,100\.00/); assert.match(html,/12,000\.00/);
  assert.doesNotMatch(html,/class="[^"]*truncate/);
});
test('payment definition is a native disclosure below the KPI value', () => {
  const { KpiCard } = load('components/KpiCard.tsx');
  const { CreditCard } = require('lucide-react');
  const html = render(h(KpiCard, {
    label: 'Effective payments', value: '83.3%', wrapValue: true,
    supportingText: 'Share of active payment records', definition: 'Six active records make up the denominator.',
    icon: CreditCard, iconClassName: '', iconContainerClassName: '',
  }));
  assert.match(html, /83\.3%.*Share of active payment records.*<details[^>]*><summary[^>]*>How it’s counted<\/summary>/);
  assert.doesNotMatch(html, /<details[^>]*\bopen(?:=|>)/);
});
test('Action Center keeps the held rank and invoice link while explaining paused actions', () => {
  const { DailyActionCenterView } = load('app/[workspaceId]/actions/_components/DailyActionCenterView.tsx');
  const [item] = actionData.collectionActions;
  const html = render(h(DailyActionCenterView, {
    workspaceId: 'synthetic', data: { ...actionData, collectionActions: [item] }, holds: { [item.id]: 'held' },
    greeting: 'Hello', pagination: { currentPage: 1, totalPages: 1, totalItems: 1, pageSize: 10 },
  }));
  assert.match(html, /Counts and ranks include rows on hold/);
  assert.match(html, /#1<\/span>/);
  assert.match(html, /Collection hold\. Collection actions paused\.<\/p><a[^>]*>View invoice<\/a>/);
  assert.doesNotMatch(html, /Actions disabled in fixture|Only today/);
});
test('automation copy distinguishes eligibility from scheduling in off, on and unknown states', () => {
  const { DailyActionCenterView } = load('app/[workspaceId]/actions/_components/DailyActionCenterView.tsx');
  for (const enabled of [false,true,null]) {
    const html = render(h(DailyActionCenterView,{workspaceId:'synthetic',data:{...actionData,automationEnabled:enabled},holds:Object.fromEntries(actionData.collectionActions.map(({id})=>[id,'clear'])),greeting:'Hello',pagination:{currentPage:1,totalPages:1,totalItems:9,pageSize:10}}));
    assert.match(html,/Eligible reminders/); assert.doesNotMatch(html,/Scheduled reminders due|Reminders ready/);
    assert.match(html, enabled===false ? /Automation is off/ : enabled===true ? /Automation is on/ : /Automation status is unavailable/);
    assert.match(html,/9/);
  }
});
test('settings preview keeps useful guidance without internal source notes', () => {
  const html = render(fixtures().brand);
  assert.doesNotMatch(html,/Source:/); assert.match(html,/Used on invoices, PDFs, and client emails/);
});
test('public invoice describes a statement descriptor without implying card checkout', () => {
  const html = render(fixtures().public);
  assert.match(html,/Statement descriptor:/); assert.doesNotMatch(html,/Card \/ Stripe|Pay by card/);
});
test('aging badges expose overdue bands to keyboard and screen reader users', () => {
  const { InvoiceRiskBadge } = load('components/invoices/InvoiceRiskBadge.tsx');
  for (const [overdueDays,rule] of [[60,/60\+ days overdue/],[15,/15–59 days overdue/],[1,/1–14 days overdue/]]) {
    const html = render(h(InvoiceRiskBadge,{overdueDays,outstanding:8200,isOverdue:true}));
    assert.match(html,/tabIndex="0"|tabindex="0"/); assert.match(html,/aria-describedby=/); assert.match(html,rule);
    assert.match(html,/Based only on overdue days/);
    assert.doesNotMatch(html,/High priority|Medium priority|Low priority|5,000/);
  }
  assert.equal(render(h(InvoiceRiskBadge,{overdueDays:0,outstanding:8200,isOverdue:false})), '');
});
test('aging key explains collectible status exclusions and separates escalation', () => {
  const html = render(fixtures().priorities);
  assert.match(html,/Only active, outstanding overdue invoices/);
  assert.match(html,/1–14 days overdue, 15–59 days overdue, or 60\+ days overdue/);
  assert.match(html,/Due-today, not-yet-due, paid and archived invoices have no overdue band/);
  assert.match(html,/Collection ordering and escalation are separate/);
});
test('eligible reminder recommendation does not claim an email is scheduled', () => {
  const { resolveRecommendedAction } = load('lib/actions/resolveRecommendedAction.ts');
  assert.equal(resolveRecommendedAction({reasons:[{type:'reminder_due'}],execution:{mode:'rule_bound'},isHighRisk:false}), 'Review and send email');
});

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load, h, renderToStaticMarkup:render, fixtures, actionData } = require('./feedback-presentation-fixtures.cjs');
test('payment total can wrap without changing separate currency amounts', () => {
  const html = render(fixtures().totals);
  assert.match(html,/57,100\.00/); assert.match(html,/12,000\.00/);
  assert.doesNotMatch(html,/class="[^"]*truncate/);
});
test('automation copy distinguishes eligibility from scheduling in off, on and unknown states', () => {
  const { DailyActionCenterView } = load('app/[workspaceId]/actions/_components/DailyActionCenterView.tsx');
  for (const enabled of [false,true,null]) {
    const html = render(h(DailyActionCenterView,{workspaceId:'synthetic',data:{...actionData,automationEnabled:enabled},greeting:'Hello',pagination:{currentPage:1,totalPages:1,totalItems:9,pageSize:10}}));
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
test('priority badges expose existing rules to keyboard and screen reader users', () => {
  const { InvoiceRiskBadge } = load('components/invoices/InvoiceRiskBadge.tsx');
  for (const [risk,rule] of [['high',/60.*5,000/],['medium',/15.*59/],['low',/1.*14/]]) {
    const html = render(h(InvoiceRiskBadge,{risk}));
    assert.match(html,/tabIndex="0"|tabindex="0"/); assert.match(html,/aria-describedby=/); assert.match(html,rule);
    assert.match(html,/Invoice is overdue/);
    if (risk === 'high') assert.match(html,/overdue and \(60\+ days overdue or 5,000\+ outstanding in the invoice currency\)/);
    else assert.match(html,/high-priority rule does not apply/);
  }
  assert.equal(render(h(InvoiceRiskBadge,{risk:'none'})), '');
});
test('priority key states the overdue prerequisite, currency and precedence', () => {
  const html = render(fixtures().priorities);
  assert.match(html,/Only overdue invoices receive a priority/);
  assert.match(html,/High: overdue and \(60\+ days overdue or 5,000\+ outstanding in the invoice currency\)/);
  assert.match(html,/Otherwise, ~ Medium: 15–59 days overdue/);
  assert.match(html,/otherwise, • Low: 1–14 days overdue/);
});
test('eligible reminder recommendation does not claim an email is scheduled', () => {
  const { resolveRecommendedAction } = load('lib/actions/resolveRecommendedAction.ts');
  assert.equal(resolveRecommendedAction({reasons:[{type:'reminder_due'}],execution:{mode:'rule_bound'},isHighRisk:false}), 'Review and send email');
});

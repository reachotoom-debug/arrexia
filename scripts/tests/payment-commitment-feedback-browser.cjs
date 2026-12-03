// One scenario for the isolated production Next.js/Auth/PostgREST browser harness.
const assert = require("node:assert/strict");

module.exports = async function checkCommitmentFeedback({ cdp, ev, login, nav, until, sql, quote, workspaceId, invoiceId, trace }) {
  const selector = '#payment-commitment form:has(input[name=operation][value="record"])';
  const formEval = code => ev(`(()=>{const f=document.querySelector(${JSON.stringify(selector)});if(!f)return null;${code}})()`);
  const nextActionCount = () => trace.requests.filter(r => r.nextAction && r.method === "POST").length;
  const eventCount = () => Number(sql(
    "select count(*) from public.invoice_payment_commitment_events where workspace_id=" +
    quote(workspaceId) + " and invoice_id=" + quote(invoiceId),
  ));
  const date = sql("select (current_date+7)::text");
  const error = "Promised amount exceeds outstanding or invoice currency precision";
  const success = "Customer commitment recorded.";
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await login("owner");
  await nav(`/${workspaceId}/invoices/${invoiceId}`, "No customer commitment recorded.");
  await until(() => formEval("return Object.getOwnPropertyNames(f).some(k=>k.startsWith('__reactFiber'));"), "record form hydrated", 140);
  const origin = await ev("performance.timeOrigin");
  await formEval(`
    f.closest('details').querySelector('summary').click();
    f.elements.namedItem('date').value=${JSON.stringify(date)};
    f.elements.namedItem('amount').value='101';
    f.elements.namedItem('confirmed').click();
    f.querySelector('button').click();
    return true;
  `);
  await until(() => ev(`document.querySelector('#payment-commitment [role="alert"]')?.textContent===${JSON.stringify(error)}`),
    "invalid amount announced as an alert", 120);
  const preserved = await formEval(`return {
    date:f.elements.namedItem('date').value,
    amount:f.elements.namedItem('amount').value,
    checked:f.elements.namedItem('confirmed').checked
  };`);
  assert.deepEqual(preserved, { date, amount: "101", checked: true });
  assert.equal(eventCount(), 0);
  const before = nextActionCount();
  await formEval(`
    f.elements.namedItem('amount').value='60';
    f.elements.namedItem('amount').dispatchEvent(new Event('input',{bubbles:true}));
    f.querySelector('button').click();
    return true;
  `);
  await until(() => ev(`document.querySelector('#payment-commitment [role="status"]')?.textContent===${JSON.stringify(success)}`),
    "record success announced without a reload", 120);
  const render = await ev(`({
    errorPresent:document.querySelector('#payment-commitment').innerText.includes(${JSON.stringify(error)}),
    origin:performance.timeOrigin,
    viewport:document.documentElement.clientWidth,
    scrollWidth:document.documentElement.scrollWidth
  })`);
  assert.equal(render.errorPresent, false);
  assert.equal(render.origin, origin, "the document did not reload");
  assert.equal(render.viewport, 390);
  assert.equal(render.scrollWidth, 390);
  assert.equal(eventCount(), 1);
  assert.ok(nextActionCount() > before, "a corrected hydrated Next action was submitted");
  trace.checks.push({ label: "Invalid amount kept values, then corrected submit replaced alert with success without reloading", ...render });
};

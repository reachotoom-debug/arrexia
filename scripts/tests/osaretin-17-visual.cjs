// Offline render of the actual dialog with seeded synthetic state and blocked actions.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const React = require('react');
const { compile } = require('@tailwindcss/node');
const { load, h, renderToStaticMarkup } = require('./feedback-presentation-fixtures.cjs');

const chrome = process.argv[2];
if (!chrome) throw new Error('Pass a local Chromium executable path.');
const output = fs.mkdtempSync(path.resolve('tmp/osaretin-17-visual-'));
const blocked = () => assert.fail('A synthetic render invoked a server action');
const history = { state: 'ready', currency: 'GBP', start: '2026-09-04', end: '2026-12-02',
  count: 2, medianDaysToPay: 32.5, latestFullPaymentDate: '2026-12-02' };

function render({ approver, topic, paymentHistory }) {
  const initial = [
    true, 'final_notice', paymentHistory ? 'Synthetic collection draft.' : null, false,
    '', '', false, topic, Boolean(paymentHistory && topic), paymentHistory,
  ];
  let index = 0;
  const { AiCollectionAssistDialog } = load('components/collections/AiCollectionAssistDialog.tsx', {
    react: { ...React, useState: value => React.useState(index < initial.length ? initial[index++] : value) },
    '@/app/[workspaceId]/actions/generateCollectionMessage': { generateCollectionMessageAction: blocked },
    '@/app/[workspaceId]/collections/privateCollectionActions': { prepareCollectionWhatsApp: blocked },
  });
  return renderToStaticMarkup(h(AiCollectionAssistDialog, {
    workspaceId: 'synthetic-workspace', invoiceId: 'synthetic-invoice',
    canApproveFinalNotice: approver, clientPhone: null,
  }));
}

(async () => {
  const scenarios = {
    unselected: render({ approver: true, topic: '', paymentHistory: null }),
    unconfirmed: render({ approver: true, topic: 'supporting_documents', paymentHistory: null }),
    history: render({ approver: true, topic: 'billing_question', paymentHistory: history }),
    unavailable: render({ approver: false, topic: '', paymentHistory: { state: 'unavailable' } }),
  };
  assert.match(scenarios.unselected, /value="" selected/);
  assert.match(scenarios.unconfirmed, /disabled=""[^>]*>Generate/);
  assert.match(scenarios.history, /32\.5 days/);
  assert.match(scenarios.history, /Optional Final Notice instructions/);
  assert.match(scenarios.unavailable, /Payment history unavailable/);
  assert.doesNotMatch(scenarios.unavailable, /Optional dispute context/);
  const candidates = Object.values(scenarios).flatMap(markup =>
    [...markup.matchAll(/class="([^"]*)"/g)].flatMap(match => match[1].split(/\s+/)));
  const compiler = await compile(fs.readFileSync('app/globals.css', 'utf8'), {
    base: path.resolve('app'), onDependency() {},
  });
  const css = compiler.build(candidates);
  for (const width of [390, 1280]) {
    for (const [name, markup] of Object.entries(scenarios)) {
      const html = path.join(output, `${width}-${name}.html`);
      const fixture = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
        <style>${css}</style>${markup}
        <script>
          const panel = document.querySelector('.shadow-lg');
          const box = panel.getBoundingClientRect();
          if (innerWidth === ${width} && box.width > 0 && box.left >= 0 && box.right <= innerWidth &&
              box.top >= 0 && box.bottom <= innerHeight &&
              panel.scrollWidth <= panel.clientWidth + 1) {
            parent.document.body.dataset.layout = 'fits';
          }
        </script>`;
      const srcdoc = fixture.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
      fs.writeFileSync(html, `<!doctype html><body><iframe width="${width}" height="800" srcdoc="${srcdoc}"></iframe>`);
      const result = spawnSync(chrome, [
        '--headless', '--no-sandbox', '--disable-gpu', '--no-first-run', '--disable-background-networking',
        '--disable-component-update', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND',
        `--user-data-dir=${path.join(output, 'chrome')}`, '--window-size=1400,900',
        '--dump-dom', pathToFileURL(html).href,
      ], { encoding: 'utf8', timeout: 15000, windowsHide: true });
      assert.equal(result.status, 0, result.error?.message ?? result.stderr);
      assert.match(result.stdout, /data-layout="fits"/, `${width}px ${name}`);
    }
  }
  console.log('Four synthetic dialog states fit at 390px and 1280px.');
})().catch(error => { console.error(error); process.exitCode = 1; });

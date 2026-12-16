// Run with node --test scripts/tests/ar-focus-browser.mjs. Provide Playwright
// (and its Chromium/WebKit binaries) locally or via NODE_PATH. No app server.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { compile } from '@tailwindcss/node';
import fixtures from './feedback-presentation-fixtures.cjs';

const { load, h, renderToStaticMarkup, root } = fixtures;
const playwright = createRequire(import.meta.url)('playwright');
const { ARREXIA_BRAND } = load('lib/brand/assets.ts');
const { WorkspaceShell } = load('app/[workspaceId]/_components/WorkspaceShell.tsx', {
  'next/navigation': { usePathname: () => '/demo/dashboard' },
  'next/link': { __esModule: true, default: ({ children, href }) => h('a', { href }, children) },
  'next/image': { __esModule: true, default: ({ src, ...props }) => {
    // setContent has no public asset server. Avoid WebKit sizing a broken
    // mobile logo to its alt text by embedding the real local icon.
    if (src === ARREXIA_BRAND.icon) {
      const icon = readFileSync(path.join(root, 'public', src));
      src = 'data:image/png;base64,' + icon.toString('base64');
    }
    return h('img', { ...props, src });
  } },
});
const { ArFocusView } = load('app/[workspaceId]/dashboard/_components/ArFocusView.tsx');
const clients = [
  { clientName: 'International Accounting and Logistics Services North America Limited', overdueAmount: 9876543210123.45 },
  { clientName: 'ExtraLongUnbrokenClientNameWithoutSpaces1234567890', overdueAmount: 123456789.12 },
  { clientName: 'Atlas', overdueAmount: 98765432.10 },
];
const band = { invoiceCount: 0, amount: 0 };
const currencies = ['USD', 'JOD'];

function dashboard(currency) {
  const data = {
    defaultCurrency: currency,
    riskOverview: { low: band, medium: band, high: band },
    arFocus: {
      overdueInvoicesCount: 0, overdueInvoices: [], overdueAging: [],
      topOverdueClients: clients,
      overdueAmount: clients.reduce((sum, client) => sum + client.overdueAmount, 0),
      collectibleOutstanding: 0, highRiskExposure: 0,
    },
  };
  return h('section', { key: currency, className: 'space-y-6' },
    h(ArFocusView, { workspaceId: 'demo', data }));
}

const html = renderToStaticMarkup(h(WorkspaceShell, {
  workspaceId: 'demo', workspaceName: 'Demo', userEmail: 'demo@example.org',
  subscription: { sidebarLabel: 'Pro' },
}, h('div', { className: 'w-full min-w-0 space-y-4 md:space-y-6' }, currencies.map(dashboard))));
const base = path.join(root, 'app');
const compiler = await compile(readFileSync(path.join(base, 'globals.css'), 'utf8'), {
  base, onDependency: () => {},
});
const css = compiler.build([...html.matchAll(/class="([^"]*)"/g)].flatMap(m => m[1].split(/\s+/)));

async function checkCard(region, currency, mobile) {
  const card = await region.evaluate(view => {
    const table = view.querySelector('table');
    const cells = [...table.querySelectorAll('th,td')];
    return {
      headers: [...table.rows[0].cells].map(cell => cell.innerText),
      rows: [...table.tBodies[0].rows].map(row => [...row.cells].map(cell => cell.innerText)),
      fits: cells.every(cell => cell.scrollWidth <= cell.clientWidth + 1),
      aligned: cells.every(cell => !cell.cellIndex || getComputedStyle(cell).textAlign === 'right'),
      wrapped: table.rows[1].cells[0].offsetHeight > 50,
      overflow: view.scrollWidth - view.clientWidth,
    };
  });
  assert.deepEqual(card.headers, ['CLIENT', 'OVERDUE AMOUNT', 'SHARE OF TOTAL']);
  assert.deepEqual(card.rows.map(row => row[0]), clients.map(client => client.clientName));
  assert.ok(card.rows.every(([, amount, share]) =>
    amount.startsWith(currency === 'USD' ? '$' : 'JOD') && share.endsWith('%')));
  assert.ok(card.rows[0][1].endsWith('9,876,543,210,123.45'));
  assert.ok(card.fits && card.aligned && card.wrapped, JSON.stringify(card));
  assert.equal(card.overflow > 1, mobile);
  if (mobile) {
    const end = await region.evaluate(view => {
      view.scrollLeft = view.scrollWidth;
      return view.scrollLeft;
    });
    assert.ok(end >= card.overflow - 1, 'Last column must be reachable');
  }
}

for (const engine of ['chromium', 'webkit']) {
  test(engine + ' offline AR Focus', async t => {
    const browser = await playwright[engine].launch();
    t.after(() => browser.close());
    for (const width of [390, 1280, 1920]) {
      for (const colorScheme of ['light', 'dark']) {
        await t.test(width + 'px ' + colorScheme, async scenario => {
          const page = await browser.newPage({ viewport: { width, height: 1100 }, colorScheme, offline: true });
          scenario.after(() => page.close());
          await page.setContent('<!doctype html><style>' + css + '</style>' + html);
          const mobile = width === 390;
          if (mobile) {
            const logo = page.locator('header img');
            await logo.evaluate(img => img.decode());
            assert.deepEqual(await logo.evaluate(img => [
              img.naturalWidth > 0, img.offsetWidth, img.offsetHeight,
            ]), [true, 48, 48]);
          }
          const layout = await page.evaluate(() => {
            const main = document.querySelector('main');
            return {
              dark: matchMedia('(prefers-color-scheme: dark)').matches,
              width: document.documentElement.scrollWidth,
              mainOverflow: main.scrollWidth - main.clientWidth,
            };
          });
          assert.deepEqual(layout, { dark: colorScheme === 'dark', width, mainOverflow: 0 });
          const regions = page.getByRole('region', { name: 'Top overdue clients', exact: true });
          assert.equal(await regions.count(), currencies.length);
          const hints = page.getByText(/Scroll horizontally to see all columns/).filter({ visible: true });
          assert.equal(await hints.count(), mobile ? currencies.length : 0);
          for (const [index, currency] of currencies.entries()) {
            await checkCard(regions.nth(index), currency, mobile);
          }
        });
      }
    }
  });
}

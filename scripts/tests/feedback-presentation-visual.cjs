// Offline browser checks against real component markup and compiled project CSS.
// No app server, environment files, database or provider is loaded.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { fixtures,renderToStaticMarkup:render,root } = require('./feedback-presentation-fixtures.cjs');
const { compile } = require('@tailwindcss/node');
// Optional local paths permit using existing browser tooling without installing packages.
const { chromium } = require(process.argv[3] || 'playwright');
(async () => {
  const stage = process.argv[2] || 'after';
  const output = path.join(root,'tmp','feedback-presentation',stage); fs.mkdirSync(output,{recursive:true});
  const markup = Object.entries(fixtures()).map(([name,node])=>`<section data-fixture="${name}" class="mb-8"><h2 class="mb-4 text-slate-900">${name}</h2>${render(node)}</section>`).join('');
  const compiler = await compile(fs.readFileSync(path.join(root,'app/globals.css'),'utf8'),{base:path.join(root,'app'),onDependency:()=>{}});
  const candidates=[...markup.matchAll(/class="([^"]*)"/g)].flatMap(m=>m[1].split(/\s+/));
  const css=compiler.build(candidates);
  const browser=await chromium.launch({executablePath:process.argv[4] || undefined,headless:true,args:['--disable-background-networking','--disable-component-update','--no-first-run']});
  const observations=[];
  try {
    const page=await browser.newPage(); await page.route('**/*',route=>route.abort());
    for(const width of [320,390,768,1280,1440]) for(const colorScheme of ['light','dark']) {
      await page.setViewportSize({width,height:1000});await page.emulateMedia({colorScheme});
      await page.setContent(`<!DOCTYPE html><html><head><style>${css}</style></head><body><main class="mx-auto max-w-7xl p-4">${markup}</main></body></html>`);
      const observation=await page.evaluate(()=>{
        const kpi=document.querySelector('[data-fixture="totals"] [title]');
        const allCurrencies=document.querySelector('[data-fixture="allCurrencies"] [title]');
        const input=document.querySelector('[data-fixture="settings"] input[name="name"]');
        // SSR forms populate values on hydration; synthetic text is used to inspect typed-value color offline.
        input.value='Synthetic Northbeam';
        const cell=document.querySelector('[data-fixture="preview"] td');
        const field=document.querySelector('[data-fixture="invoice"] input[name="issueDate"]');
        const search=document.querySelector('[data-fixture="search"] input');
        const disabled=document.querySelector('[data-fixture="archivedInvoice"] input:disabled');
        const contrastOnWhite = element => {
          const canvas=document.createElement('canvas');const context=canvas.getContext('2d');
          context.fillStyle=getComputedStyle(element).color;context.fillRect(0,0,1,1);
          const rgb=[...context.getImageData(0,0,1,1).data].slice(0,3).map(v=>v/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
          return 1.05/(0.2126*rgb[0]+0.7152*rgb[1]+0.0722*rgb[2]+0.05);
        };
        const overdueLabel=[...document.querySelectorAll('[data-fixture="clients"] span')].find(el=>el.textContent==='Overdue');
        const previewStatusContrast=['preview','paymentPreview','invoicePreview'].map(name=>{
          const status=[...document.querySelectorAll(`[data-fixture="${name}"] td span`)].find(el=>el.textContent==='INSERT');
          const warning=[...document.querySelectorAll(`[data-fixture="${name}"] td div, [data-fixture="${name}"] td li, [data-fixture="${name}"] td span`)].reverse().find(el=>el.textContent==='Synthetic warning: review before import.');
          return {name,status:contrastOnWhite(status),warning:contrastOnWhite(warning)};
        });
        return {totalText:kpi.textContent,totalClipped:kpi.scrollWidth>kpi.clientWidth+1,allCurrenciesClipped:allCurrencies.scrollWidth>allCurrencies.clientWidth+1,inputColor:getComputedStyle(input).color,previewColor:getComputedStyle(cell).color,invoiceColor:field?getComputedStyle(field).color:null,bodyColor:getComputedStyle(document.body).color,typedContrast:contrastOnWhite(input),previewContrast:contrastOnWhite(cell),previewStatusContrast,searchContrast:contrastOnWhite(search),clientLabelContrast:contrastOnWhite(overdueLabel),disabled:disabled?.disabled,disabledColor:disabled?getComputedStyle(disabled).color:null,placeholderColor:getComputedStyle(search,'::placeholder').color};
      });
      observations.push({width,colorScheme,...observation});
      await page.screenshot({path:path.join(output,`${width}-${colorScheme}.png`),fullPage:true});
      if([390,1280].includes(width)) for(const name of ['totals','allCurrencies','settings','preview','paymentPreview','invoicePreview','invoice','priorities','arFocus','clients','public','actions']) {
        await page.locator(`[data-fixture="${name}"]`).screenshot({path:path.join(output,`${width}-${colorScheme}-${name}.png`)});
      }
      if(stage==='after') {
        const key=page.locator('[data-fixture="priorities"] summary');await key.focus();await page.keyboard.press('Enter');
        assert.equal(await key.evaluate(el=>el.parentElement.open),true,'Priority key opens with keyboard');
        const badge=page.locator('[data-fixture="priorities"] [aria-describedby]:visible').first();await badge.focus();
        assert.equal(await badge.evaluate(el=>el===document.activeElement),true);
      }
      if(stage==='after') {
        assert.equal(observation.totalClipped,false,`Currency total clipped: ${width} ${colorScheme}`);
        assert.equal(observation.allCurrenciesClipped,false);
        assert.notEqual(observation.inputColor,'rgb(237, 237, 237)');assert.notEqual(observation.previewColor,'rgb(237, 237, 237)');
        assert.ok(observation.typedContrast>=4.5);assert.ok(observation.previewContrast>=4.5);assert.ok(observation.searchContrast>=4.5);
        assert.equal(observation.disabled,true);assert.notEqual(observation.disabledColor,observation.inputColor);
        assert.ok(observation.clientLabelContrast>=4.5,'Client overdue label is readable');
        for(const status of observation.previewStatusContrast) {assert.ok(status.status>=4.5,`${status.name} status contrast`);assert.ok(status.warning>=4.5,`${status.name} warning contrast`);}
      }
    }
    fs.writeFileSync(path.join(output,'observations.json'),JSON.stringify(observations,null,2));console.log(JSON.stringify(observations,null,2));
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

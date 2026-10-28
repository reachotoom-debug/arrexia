// Offline, synthetic presentation comparison. No application server or environment files.
// Usage: node scripts/tests/feedback-responsive-acceptance.cjs <snapshot-dir> <existing-playwright-path> <existing-browser-exe>
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { compile } = require('@tailwindcss/node');
const { chromium } = require(process.argv[3] || 'playwright');
const { fixtures, load, h, renderToStaticMarkup: render, root, setSourceOverrides } = require('./feedback-presentation-fixtures.cjs');
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const snapshotDir = path.resolve(process.argv[2]);
assert.ok(snapshotDir.startsWith(path.join(root,'tmp')+path.sep));
const sourceBefore = JSON.parse(fs.readFileSync(path.join(snapshotDir,'source-before-wording.json'),'utf8'));
const sourceBaseline = JSON.parse(fs.readFileSync(path.join(snapshotDir,'source-d04a697.json'),'utf8'));
const output = fs.mkdtempSync(path.join(snapshotDir,'viewport-run-'));
const cases = [];
const screenshots = [];

function screens(sources) {
  setSourceOverrides(sources);
  const f = fixtures();
  const { PageContainer } = load('components/layout/PageContainer.tsx');
  const { SettingsWidth } = load('app/[workspaceId]/settings/_components/SettingsWidth.tsx');
  const { KpiCard } = load('components/KpiCard.tsx');
  const { DollarSign } = require('lucide-react');
  const { formatKpiMoneyTotals } = load('lib/format/kpiMoney.ts');
  const amounts = formatKpiMoneyTotals([{currency:'GBP',amount:57100},{currency:'USD',amount:12000}],'GBP');
  const kpi = (label,value,wrapValue=false) => h(KpiCard,{label,value,wrapValue,supportingText:wrapValue?'Totals shown separately by currency.':'Synthetic workspace summary',icon:DollarSign,iconClassName:'text-blue-600',iconContainerClassName:'bg-blue-50'});
  const definitions = [
    ['payments','tables',false,h('div',{className:'space-y-6'},h('div',{className:'grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'},kpi('Total Payments',11),kpi('Total Amount Paid',amounts.value,true),kpi('Unique Clients',6),kpi('Effective Payment Records (%)','100%')),f.search,f.paymentCards)],
    ['currencies','tables',false,f.allCurrencies],
    ['settings','narrow',true,h('div',{className:'space-y-6'},f.brand,f.settings)],
    ['import-clients','tables',true,f.preview],
    ['import-invoices','tables',true,f.invoicePreview],
    ['import-payments','tables',true,f.paymentPreview],
    ['priorities','tables',false,f.priorities],
    ['templates','narrow',true,f.templates],
    ['reminder-cards','tables',false,f.reminderCards],
    ['invoice-form','narrow',false,f.invoice],
  ];
  return definitions.map(([name,variant,settings,node])=>{
    const content = settings ? h(SettingsWidth,null,node) : node;
    // Structural classes mirror WorkspaceShell: 224px desktop sidebar, mobile header,
    // min-w-0 flex children and the actual PageContainer/SettingsWidth components.
    // Authentication, navigation effects and providers are deliberately unavailable.
    const markup = render(h('div',{className:'flex h-screen min-h-0 w-full min-w-0 flex-col overflow-x-hidden lg:flex-row'},
      h('aside',{className:'hidden h-screen w-56 shrink-0 flex-col border-r bg-white p-4 lg:flex','aria-label':'Synthetic workspace sidebar'},h('p',{className:'mb-6 font-semibold text-slate-900'},'Synthetic Northbeam'),h('nav',null,['Actions','Invoices','Payments','Reminders','Settings'].map(label=>h('a',{key:label,href:'#',className:'mb-2 block rounded-lg p-2 text-sm text-slate-600'},label)))),
      h('div',{className:'flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-x-hidden overflow-y-hidden'},
        h('header',{className:'flex shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 md:hidden'},h('button',{type:'button','aria-label':'Open menu',className:'rounded-lg p-2 text-slate-700'},'☰'),h('span',{className:'font-semibold text-slate-900'},'Arrexia · synthetic workspace')),
        h('main',{'data-workspace-main':true,className:'flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto bg-slate-50'},h(PageContainer,{variant},h('section',{'data-screen':name,className:'min-w-0'},h('h1',{className:'mb-4 text-xl font-semibold text-slate-900'},name==='priorities'?'Invoices':name.replaceAll('-',' ')),content))))));
    return {name,markup};
  });
}

(async()=>{
  const scenarioScreens = [
    {name:'d04a697',screens:screens(sourceBaseline)},
    {name:'before-wording',screens:screens(sourceBefore)},
    {name:'after',screens:screens(null)},
  ];
  const compiler = await compile(fs.readFileSync(path.join(root,'app/globals.css'),'utf8'),{base:path.join(root,'app'),onDependency:()=>{}});
  const candidates = scenarioScreens.flatMap(s=>s.screens.flatMap(screen=>[...screen.markup.matchAll(/class="([^"]*)"/g)].flatMap(m=>m[1].split(/\s+/))));
  const css = compiler.build(candidates);
  const browser = await chromium.launch({executablePath:process.argv[4]||undefined,headless:true,args:['--disable-background-networking','--disable-component-update','--no-first-run']});
  try {
    const page=await browser.newPage({deviceScaleFactor:1});
    await page.route('**/*',route=>route.abort());
    for(const scenario of scenarioScreens) {
      const dir=path.join(output,scenario.name);fs.mkdirSync(dir);
      for(const width of [320,390,1280]) for(const colorScheme of ['light','dark']) for(const screen of scenario.screens) {
        await page.setViewportSize({width,height:1000});await page.emulateMedia({colorScheme});
        await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${screen.markup}</body></html>`);
        // Populate presentation values only: no React hydration, submission or event dispatch.
        await page.evaluate(()=>{
          const values={name:'Synthetic Northbeam',email:'billing@example.invalid',taxNumber:'SYNTHETIC-123',invoiceNumber:'SYN-2026-001',issueDate:'2026-10-25',dueDate:'2026-11-24','items.0.name':'Synthetic service','items.0.quantity':'2','items.0.unit_price':'50'};
          for(const [name,value] of Object.entries(values)){const input=document.querySelector(`input[name="${name}"]`);if(input)input.value=value;}
        });
        let keyboard=null;
        if(screen.name==='priorities' && scenario.name!=='d04a697') {
          let keyReached=false;
          for(let i=0;i<20;i++){await page.keyboard.press('Tab');if(await page.evaluate(()=>document.activeElement.tagName==='SUMMARY')){keyReached=true;break;}}
          assert.ok(keyReached,'Tab must reach the priority key');await page.keyboard.press('Enter');
          assert.equal(await page.locator('details').evaluate(e=>e.open),true);
          let badgeReached=false;
          for(let i=0;i<15;i++){await page.keyboard.press('Tab');if(await page.evaluate(()=>document.activeElement.hasAttribute('aria-describedby'))){badgeReached=true;break;}}
          keyboard=await page.evaluate(()=>{const el=document.activeElement;return {outline:getComputedStyle(el).outlineStyle,focusVisible:el.matches(':focus-visible'),description:document.getElementById(el.getAttribute('aria-describedby'))?.textContent};});
          keyboard.tabReachedKey=keyReached;keyboard.tabReachedBadge=badgeReached;
          assert.ok(badgeReached&&keyboard.focusVisible&&keyboard.outline!=='none');
          if(scenario.name==='after')assert.match(keyboard.description,/Invoice is overdue/);
          await page.locator('main').evaluate(el=>el.scrollTop=0);
        }
        const observation=await page.evaluate(()=>{
          const main=document.querySelector('main');
          const visible=el=>el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden';
          const identify=el=>`${el.tagName.toLowerCase()}${el.getAttribute('aria-label')?'['+el.getAttribute('aria-label')+']':''}.${[...el.classList].slice(0,3).join('.')}`;
          const scrollContainers=[...document.querySelectorAll('[data-screen] *')].filter(el=>visible(el)&&el.clientWidth>0&&el.scrollWidth>el.clientWidth+1&&['auto','scroll'].includes(getComputedStyle(el).overflowX));
          const tableScroll=scrollContainers.filter(el=>el.querySelector('table')).map(el=>({element:identify(el),clientWidth:el.clientWidth,scrollWidth:el.scrollWidth}));
          const nonTableScroll=scrollContainers.filter(el=>!el.querySelector('table')).map(el=>({element:identify(el),clientWidth:el.clientWidth,scrollWidth:el.scrollWidth}));
          const leaked=[];
          for(const el of document.querySelectorAll('[data-screen] *')){
            if(!visible(el)||el.clientWidth===0)continue;
            const rect=el.getBoundingClientRect();if(rect.right<=innerWidth+1&&rect.left>=-1)continue;
            let parent=el.parentElement,contained=false;
            while(parent&&parent!==main){if(['auto','scroll','hidden','clip'].includes(getComputedStyle(parent).overflowX)){contained=true;break;}parent=parent.parentElement;}
            if(!contained)leaked.push({element:identify(el),left:Math.round(rect.left),right:Math.round(rect.right)});
          }
          const totals=[...document.querySelectorAll('p')].filter(el=>el.textContent.includes('57,100.00')||el.textContent.includes('1,234,567.89')).map(el=>({text:el.textContent,clipped:el.scrollWidth>el.clientWidth+1}));
          return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,mainClientWidth:main.clientWidth,mainScrollWidth:main.scrollWidth,tableScroll,nonTableScroll,leaked:leaked.slice(0,12),totals};
        });
        const result={scenario:scenario.name,screen:screen.name,width,colorScheme,...observation,keyboard};cases.push(result);
        // fullPage:false is intentional: every PNG is exactly width × 1000 pixels.
        const capture=async suffix=>{const file=path.join(dir,`${width}-${colorScheme}-${screen.name}${suffix}.png`);await page.screenshot({path:file,fullPage:false});screenshots.push(path.relative(output,file));};
        await capture('');
        if(await page.locator('main').evaluate(el=>el.scrollHeight>el.clientHeight+1)){await page.locator('main').evaluate(el=>el.scrollTop=el.scrollHeight);await capture('-bottom');await page.locator('main').evaluate(el=>el.scrollTop=0);}
        if(observation.tableScroll.length){
          result.tableScrollPositions=await page.evaluate(()=>{
            const scrollers=[...document.querySelectorAll('[data-screen] *')].filter(el=>el.getClientRects().length&&el.clientWidth>0&&el.scrollWidth>el.clientWidth+1&&el.querySelector('table')&&['auto','scroll'].includes(getComputedStyle(el).overflowX));
            for(const el of scrollers)el.scrollLeft=el.scrollWidth;
            scrollers[0]?.scrollIntoView({block:'center'});
            return scrollers.map(el=>({scrollLeft:el.scrollLeft,maxScrollLeft:el.scrollWidth-el.clientWidth}));
          });
          assert.ok(result.tableScrollPositions.every(x=>x.scrollLeft>0),'Overflow tables must actually scroll');
          await capture('-table-right');
        }
      }
      console.log(`Captured ${scenario.name}: ${cases.filter(x=>x.scenario===scenario.name).length} screen/viewport/theme cases`);
    }
  } finally {await browser.close();setSourceOverrides(null);}
  const paired=cases.filter(x=>x.scenario==='after').map(after=>{
    const match=scenario=>cases.find(x=>x.scenario===scenario&&x.screen===after.screen&&x.width===after.width&&x.colorScheme===after.colorScheme);
    const before=match('before-wording'),baseline=match('d04a697');
    const signature=x=>JSON.stringify({documentWidth:x.documentWidth,mainScrollWidth:x.mainScrollWidth,tableScroll:x.tableScroll,nonTableScroll:x.nonTableScroll,leaked:x.leaked});
    return {screen:after.screen,width:after.width,colorScheme:after.colorScheme,sameGeometryAsBeforeWordChange:signature(after)===signature(before),baselineDocumentWidth:baseline.documentWidth,beforeDocumentWidth:before.documentWidth,afterDocumentWidth:after.documentWidth,baselineMainScrollWidth:baseline.mainScrollWidth,afterMainScrollWidth:after.mainScrollWidth,baselineLeak:baseline.leaked,beforeLeak:before.leaked,afterLeak:after.leaked,baselineClippedTotal:baseline.totals.some(x=>x.clipped),afterClippedTotal:after.totals.some(x=>x.clipped)};
  });
  const report={asOfDate:'2026-10-25',offline:true,hydratedWorkflowsVerified:false,shell:'Static structural WorkspaceShell replica with actual PageContainer and SettingsWidth; synthetic nav only',identicalFixtureGeneratorForAllScenarios:true,fixtureGeneratorSha256:digest(fs.readFileSync(path.join(__dirname,'feedback-presentation-fixtures.cjs'))),baselineSourceSha256:digest(JSON.stringify(sourceBaseline)),beforeWordChangeSourceSha256:digest(JSON.stringify(sourceBefore)),cases,paired,screenshots};
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2),{flag:'wx'});
  const unexpected=paired.filter(x=>!x.sameGeometryAsBeforeWordChange||x.afterDocumentWidth>x.width||x.afterMainScrollWidth>x.baselineMainScrollWidth||x.afterClippedTotal||x.afterLeak.some(leak=>!x.baselineLeak.some(base=>JSON.stringify(base)===JSON.stringify(leak))));
  console.log(JSON.stringify({output,cases:cases.length,screenshots:screenshots.length,unexpected,baselineOverflow:paired.filter(x=>x.baselineLeak.length).map(x=>({screen:x.screen,width:x.width,baseline:x.baselineLeak,after:x.afterLeak}))},null,2));
  assert.equal(unexpected.length,0,'Review any introduced overflow before acceptance');
})().catch(error=>{console.error(error);process.exitCode=1;});

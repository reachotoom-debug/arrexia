// Offline component rendering only: no app server, database, credentials or provider.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {load,h,renderToStaticMarkup:render,actionData,setSourceOverrides}=require('./feedback-presentation-fixtures.cjs');
const {compile}=require('@tailwindcss/node');
const {chromium}=require(process.argv[2] || 'playwright');
const root=process.cwd(),output=path.join(root,'tmp','collection-followup-visual');
const contacts=[{id:'synthetic-0108',invoiceNumber:'INV-0108',clientName:'Synthetic Lumen',currency:'GBP',outstanding:8200,overdueDays:11,lastContactAt:'2026-10-25T09:00:00Z',nextEligibleDate:'2026-10-28'},
  {id:'synthetic-0120',invoiceNumber:'INV-0120',clientName:'Synthetic Orbit',currency:'USD',outstanding:15000,overdueDays:16,lastContactAt:'2026-10-24T09:00:00Z',nextEligibleDate:null}];
(async()=>{
  fs.mkdirSync(output,{recursive:true});
  const {DailyActionCenterView}=load('app/[workspaceId]/actions/_components/DailyActionCenterView.tsx');
  const {resolveRecommendedAction}=load('lib/actions/resolveRecommendedAction.ts');
  const data={...actionData,recentContacts:contacts,collectionActions:actionData.collectionActions.map(row=>({...row,recommendedAction:resolveRecommendedAction({...row,execution:row.execution})}))};
  const make=(empty,Component=DailyActionCenterView,viewData=data)=>render(h(Component,{workspaceId:'synthetic',greeting:'Hello, synthetic Northbeam',data:empty?{...viewData,summary:{...viewData.summary,actionsTodayCount:0},collectionActions:[]}:viewData,pagination:{currentPage:1,totalPages:1,totalItems:empty?0:data.collectionActions.length,pageSize:10}}));
  const paginatedData={...data,recentContactPagination:{currentPage:60,totalPages:125,totalItems:2500,pageSize:20}};
  const views={queue:make(false),empty:make(true),paginated:make(true,DailyActionCenterView,paginatedData)};
  const viewPath='app/[workspaceId]/actions/_components/DailyActionCenterView.tsx';
  setSourceOverrides({[viewPath]:execFileSync('git',['show','HEAD:'+viewPath],{encoding:'utf8',windowsHide:true})});
  const Before=load(viewPath).DailyActionCenterView;
  const baselineViews={queue:make(false,Before),empty:make(true,Before),paginated:make(true,Before,paginatedData)};setSourceOverrides(null);
  const candidates=[...Object.values(views),...Object.values(baselineViews)].join('').matchAll(/class="([^"]*)"/g);
  const classes=[...candidates].flatMap(m=>m[1].replaceAll('&amp;','&').replaceAll('&gt;','>').replaceAll('&lt;','<').split(/\s+/)).concat(['flex','hidden','lg:block','w-60','shrink-0','min-w-0','flex-1','w-full','max-w-7xl','mx-auto','p-4','sm:p-6','bg-slate-50','text-slate-900','min-h-screen']);
  const compiler=await compile(fs.readFileSync('app/globals.css','utf8'),{base:path.join(root,'app'),onDependency:()=>{}});
  const css=compiler.build(classes);
  const browser=await chromium.launch({headless:true,executablePath:process.argv[3] || undefined,args:['--disable-background-networking','--disable-component-update','--no-first-run']});
  const observations=[];
  try{
    for(const width of [320,390,1440])for(const colorScheme of ['light','dark'])for(const [view,markup] of Object.entries(views)){
      const page=await browser.newPage({viewport:{width,height:1000},colorScheme});
      await page.route('**/*',route=>route.abort());
      const shell=content=>`<!doctype html><html><head><style>${css}</style></head><body><div class="flex min-h-screen w-full bg-slate-50 text-slate-900"><aside class="hidden lg:block w-60 shrink-0 p-4">Synthetic workspace sidebar</aside><main class="min-w-0 flex-1"><div class="mx-auto w-full max-w-7xl p-4 sm:p-6">${content}</div></main></div></body></html>`;
      const prefix=`${width}-${colorScheme}-${view}`;
      await page.setContent(shell(baselineViews[view]));
      const baselineWidth=await page.evaluate(()=>document.documentElement.scrollWidth);
      await page.screenshot({path:path.join(output,prefix+'-baseline-viewport.png'),fullPage:false});
      await page.setContent(shell(markup));
      const observation=await page.evaluate(()=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,tableScrollers:[...document.querySelectorAll('.overflow-x-auto')].map(el=>({width:el.clientWidth,scrollWidth:el.scrollWidth})),outside:[...document.querySelectorAll('body *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1&&!el.closest('.overflow-x-auto')).map(el=>({tag:el.tagName,classes:el.className,right:el.getBoundingClientRect().right,text:el.textContent.slice(0,70)})).slice(0,12)}));
      await page.screenshot({path:path.join(output,prefix+'-viewport.png'),fullPage:false});
      assert.ok(observation.documentWidth<=Math.max(width,baselineWidth)+1,`new whole-page overflow ${width} ${view}`);
      await page.locator('#recent-contacts-heading').scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(output,prefix+'-recent.png'),fullPage:false});
      const history=page.getByRole('link',{name:'View reminder history'});
      await history.focus();assert.equal(await history.evaluate(el=>el===document.activeElement),true);
      observations.push({width,colorScheme,view,baselineWidth,...observation});await page.close();
    }
  }finally{await browser.close();}
  fs.writeFileSync(path.join(output,'observations.json'),JSON.stringify(observations,null,2));
  console.log(JSON.stringify({output,observations,hydratedWorkflows:false}));
})().catch(error=>{console.error(error);process.exitCode=1;});

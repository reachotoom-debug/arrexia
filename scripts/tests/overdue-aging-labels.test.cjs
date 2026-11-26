const {test}=require('node:test');
const assert=require('node:assert/strict');
const {load,h,renderToStaticMarkup:render}=require('./feedback-presentation-fixtures.cjs');

test('aging depends on overdue days, never the balance threshold',()=>{
  const {getOverdueAgingBand,OVERDUE_AGING_LABELS}=load('lib/collections/overdueAging.ts');
  const band=(overdueDays,outstanding=180,extra={})=>getOverdueAgingBand({overdueDays,outstanding,isOverdue:true,...extra});
  for(const [days,expected] of [[1,'low'],[14,'low'],[15,'medium'],[59,'medium'],[60,'high'],[114,'high']])assert.equal(band(days),expected);
  assert.equal(band(67,180),'high'); // Osaretin small-old invoice, October 25, 2026
  assert.equal(band(11,8200),'low'); // large, recently overdue
  assert.equal(band(35,48000),'medium');
  assert.equal(OVERDUE_AGING_LABELS.high,'60+ days overdue');
  for(const days of [0,-1,NaN,Infinity])assert.equal(band(days),null);
  for(const extra of [{isOverdue:false},{archivedAt:'2026-10-25'},{status:'paid'},{status:'draft'},{status:'void'}])assert.equal(band(67,180,extra),null);
  assert.equal(band(67,0),null);
});

test('invoice badge presents explicit aging and excludes noncollectible invoices',()=>{
  const {InvoiceRiskBadge}=load('components/invoices/InvoiceRiskBadge.tsx');
  const props={overdueDays:11,outstanding:8200,isOverdue:true};
  const html=render(h(InvoiceRiskBadge,props));
  assert.match(html,/1–14 days overdue/);assert.doesNotMatch(html,/High priority|5,000/);
  for(const extra of [{isOverdue:false},{outstanding:0},{archivedAt:'2026-10-25'}])assert.equal(render(h(InvoiceRiskBadge,{...props,...extra})), '');
});

test('mobile invoice aging is below the truncated title so the complete label remains available',()=>{
  const {InvoicesTable}=load('app/[workspaceId]/invoices/_components/InvoicesTable.tsx');
  const html=render(h(InvoicesTable,{workspaceId:'synthetic',searchParams:{},invoices:[{id:'one',invoice_number:'INV-ONE',client_name:'Synthetic',displayStatusNormalized:'overdue',outstanding:8200,total:8200,totalPaid:0,currency:'GBP',risk:'high',overdueDays:11,archived_at:null}]}));
  assert.match(html,/flex flex-col items-start gap-1 text-xs text-slate-600[\s\S]*?aria-label="1–14 days overdue"/);
  const titleStart=html.indexOf('flex min-w-0 items-center gap-2');
  assert.ok(titleStart>=0);
  assert.doesNotMatch(html.slice(titleStart,html.indexOf('</div>',titleStart)),/aria-label="1–14 days overdue"/);
});

test('due-today, future, paid and void status never receive an overdue band on October 25',()=>{
  const {evaluateWorkspaceInvoiceAging}=load('lib/invoices/workspaceInvoiceAging.ts');
  const {getOverdueAgingBand}=load('lib/collections/overdueAging.ts');
  for(const extra of [{dueDate:'2026-10-25'},{dueDate:'2026-10-26'},{baseStatus:'paid',outstanding:0},{baseStatus:'void'}]){
    const params={baseStatus:'sent',outstanding:8200,paid:0,dueDate:'2026-08-01',referenceInstant:new Date('2026-10-25T12:00:00Z'),workspaceTimeZone:'Europe/London',...extra};
    const result=evaluateWorkspaceInvoiceAging(params);
    assert.equal(getOverdueAgingBand({...result,outstanding:params.outstanding,status:result.displayStatus}),null);
  }
});

test('query filters use exact aging boundaries and retain existing workspace predicates',()=>{
  const {applyOverdueAgingFilter}=load('lib/collections/overdueAging.ts');
  const rows=[{workspace:'a',days:67,amount:180},{workspace:'a',days:11,amount:8200},{workspace:'a',days:35,amount:48000},{workspace:'b',days:67,amount:180}];
  for(const [band,expected] of [['high',67],['medium',35],['low',11]]){
    const filters=[r=>r.workspace==='a'];const q={eq(k,v){assert.equal(k,'display_status');assert.equal(v,'overdue');return q},gt(k,v){assert.equal(k,'outstanding');filters.push(r=>r.amount>v);return q},gte(k,v){assert.equal(k,'overdue_days');filters.push(r=>r.days>=v);return q},lte(k,v){assert.equal(k,'overdue_days');filters.push(r=>r.days<=v);return q}};
    assert.equal(applyOverdueAgingFilter(q,band),q);assert.deepEqual(rows.filter(r=>filters.every(f=>f(r))).map(r=>r.days),[expected]);
  }
});

test('legacy invoice priority links cannot present archived rows as an overdue band',()=>{
  const {resolveInvoiceAgingView,LEGACY_PRIORITY_FILTER_NOTICE}=load('lib/collections/overdueAging.ts');
  for(const view of ['smart-high-risk','smart-medium-risk','smart-low-risk']){
    assert.equal(resolveInvoiceAgingView('archived',view),'default');
    assert.equal(resolveInvoiceAgingView('all',view),view);
  }
  assert.match(LEGACY_PRIORITY_FILTER_NOTICE,/using days only/);
  assert.match(LEGACY_PRIORITY_FILTER_NOTICE,/amount-based priority classification no longer/);
});

test('actual dashboard separates aging summaries from unchanged age/amount exposure',async()=>{
  const ws='synthetic';
  const invoice=(id,amount,days,currency='GBP')=>({id,workspace_id:ws,currency,total:amount,paid:0,outstanding:amount,base_status:'sent',display_status:'overdue',is_overdue:true,overdue_days:days,risk_level:'high',archived_at:null,client_is_active:true,client_archived_at:null,client_id:id,client_name:id,invoice_number:id,due_date:'2026-08-01',issue_date:'2026-07-01'});
  const tables={settings:[{workspace_id:ws,default_currency:'GBP',timezone:'Europe/London'}],workspaces:[{id:ws,name:'Synthetic'}],invoices_view:[invoice('small-old',180,67),invoice('large-young',8200,11),invoice('large-old',48000,35),invoice('other-currency',99999,67,'USD'),{...invoice('foreign',99999,67),workspace_id:'other'},{...invoice('archived',99999,67),archived_at:'2026-10-25'}]};
  const db={from(table){let filters=[],start=0,end=Infinity,single=false;const q={select(){return q},eq(k,v){filters.push(r=>r[k]===v);return q},is(k,v){filters.push(r=>(r[k]??null)===v);return q},gte(){return q},not(){return q},order(){return q},range(a,b){start=a;end=b;return q},maybeSingle(){single=true;return q},then(resolve,reject){const rows=(tables[table]??[]).filter(r=>filters.every(f=>f(r)));return Promise.resolve({data:single?rows[0]??null:rows.slice(start,end+1),count:rows.length,error:null}).then(resolve,reject)}};return q}};
  const calendar=load('lib/datetime/workspaceCalendar.ts');
  const {getDashboardData}=load('app/[workspaceId]/dashboard/_utils/dataLoader.ts',{'@/lib/supabase/server':{supabaseServer:async()=>db},'@/lib/datetime/workspaceCalendar':{...calendar,getWorkspaceCalendarDateNow:()=> '2026-10-25'}});
  const data=await getDashboardData(ws,'GBP');
  assert.equal(data.riskOverview.high.amount,180);assert.equal(data.riskOverview.medium.amount,48000);assert.equal(data.riskOverview.low.amount,8200);
  assert.equal(data.arFocus.highRiskExposure,56380); // retained canonical internal heuristic, not renamed as an aging band
});

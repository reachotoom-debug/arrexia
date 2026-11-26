// Offline synthetic Northbeam examples, evaluated on Osaretin's answer-key date.
const {test}=require('node:test');
const a=require('node:assert/strict');
const {load,h,renderToStaticMarkup:render}=require('./feedback-presentation-fixtures.cjs');
const TODAY='2026-10-25', WS='northbeam-synthetic';
const invoice=(id,amount,days,currency='GBP')=>({id,invoice_number:id,client_id:id,client_name:id,
  due_date:new Date(Date.UTC(2026,9,25-days)).toISOString().slice(0,10),outstanding:amount,total:amount,paid:0,
  currency,overdue_days:days,is_overdue:days>0,base_status:'sent',display_status:'overdue',client_is_active:true,client_archived_at:null});
const bright=invoice('brightwave',48000,35),kite=invoice('kite',180,67),lumen=invoice('lumen',8200,11);
const rule={id:'final',name:'Final overdue',trigger_type:'after_due',offset_days:14,for_status:'any',is_enabled:true,
  template_id:'tpl',sort_order:1,reminder_template:{id:'tpl',workspace_id:WS,is_enabled:true}};
const history=(inv,changes={})=>({invoice_id:inv.id,rule_id:null,status:'sent',sent_at:'2026-10-25T09:00:00Z',channel:'email',...changes});
const recent=(invoices,historyRows,rules=[rule],extra={})=>load('lib/actions/recentCollectionContacts.ts').buildRecentCollectionContacts({
  workspaceId:WS,evaluationDate:TODAY,workspaceTimeZone:'Europe/London',invoices,historyRows,rules,
  invoiceDeliveryRows:[],clientEmailsByClientId:new Map(invoices.map(i=>[i.id,'synthetic@example.invalid'])),...extra});

test('Northbeam: group currencies, then escalation, amount, age, stable ID; never mutate inputs',()=>{
  const {compareCollectionPriority}=load('lib/collections/priority.ts');
  const rows=[kite,bright,invoice('usd-huge',999999,90,'USD'),lumen,invoice('tie-b',180,67),invoice('tie-a',180,67)];
  const mapped=rows.map(i=>({id:i.id,currency:i.currency,outstanding:i.outstanding,overdueDays:i.overdue_days}));
  a.deepEqual([...mapped].sort(compareCollectionPriority).map(i=>i.id),['brightwave','lumen','kite','tie-a','tie-b','usd-huge']);
  a.equal(mapped[0].id,'kite');
  const extra=[invoice('young-large',100000,29),invoice('escalation',5000,30),invoice('younger',500,10),invoice('older',500,20)]
    .map(i=>({id:i.id,currency:i.currency,outstanding:i.outstanding,overdueDays:i.overdue_days}));
  a.deepEqual(extra.sort(compareCollectionPriority).map(i=>i.id),['escalation','young-large','older','younger']);
});
test('shared escalation recommendation uses existing AND predicate; High alone does not mean escalate',()=>{
  const {resolveRecommendedAction}=load('lib/actions/resolveRecommendedAction.ts');
  const {collectionRecommendation}=load('lib/collections/priority.ts');
  const p={reasons:[{type:'reminder_due'}],execution:{mode:'manual'},isHighRisk:true,outstanding:48000,overdueDays:35};
  a.equal(resolveRecommendedAction(p),collectionRecommendation(35,48000));
  a.match(resolveRecommendedAction(p),/Escalate/);
  a.doesNotMatch(resolveRecommendedAction({...p,overdueDays:29}),/Escalate/);
  a.doesNotMatch(resolveRecommendedAction({...p,outstanding:4999}),/Escalate/);
  a.equal(resolveRecommendedAction({...p,execution:{mode:'view_only'}}),collectionRecommendation(35,48000));
});
test('ordinal priority resets within each currency before pagination',()=>{
  const {buildDailyActionCategories}=load('lib/actions/buildDailyActionCategories.ts');
  const rows=[bright,kite,invoice('orbit',15000,16,'USD')].map(i=>({...i,invoiceNumber:i.id,clientId:i.id,clientName:i.id,
    isOverdue:true,overdueDays:i.overdue_days,baseStatus:'sent',clientIsActive:true,dueDate:i.due_date}));
  const result=buildDailyActionCategories({invoices:rows,reminderEligibleInvoiceIds:new Set(rows.map(i=>i.id)),sentReminderDatesByInvoiceId:new Map(),defaultCurrency:'GBP',sentInvoiceCount:3,evaluationDate:TODAY});
  a.deepEqual(Array.from(result.collectionActions,i=>[i.id,i.priorityWithinCurrency]),[['brightwave',1],['kite',2],['orbit',1]]);
});
test('successful email remains visible after its action disappears, with current residual balance',()=>{
  const i={...lumen,paid:1000,total:9200};
  const rows=recent([i],[history(i)]);
  a.equal(rows.length,1); a.equal(rows[0].outstanding,8200); a.equal(rows[0].lastContactAt,'2026-10-25T09:00:00Z');
  a.equal(rows[0].nextEligibleDate,'2026-10-28'); // due+14, not lastContact+7
  const {buildDailyActionCategories}=load('lib/actions/buildDailyActionCategories.ts');
  const today=buildDailyActionCategories({invoices:[{...i,invoiceNumber:i.id,clientId:i.id,clientName:i.id,
    isOverdue:true,overdueDays:11,baseStatus:'sent',clientIsActive:true,dueDate:i.due_date}],
    reminderEligibleInvoiceIds:new Set(),sentReminderDatesByInvoiceId:new Map([[i.id,[TODAY]]]),
    defaultCurrency:'GBP',sentInvoiceCount:1,evaluationDate:TODAY});
  a.equal(today.collectionActions.length,0); a.equal(rows.length,1);
});
test('recurrence respects contact cooldown without shifting its due-date anchor',()=>{
  const rows=recent([bright],[history(bright)]);
  a.equal(rows[0].nextEligibleDate,'2026-11-01');
  const previous=recent([bright],[history(bright,{sent_at:'2026-10-24T09:00:00Z'})]);
  a.equal(previous[0].nextEligibleDate,'2026-10-31'); // cooldown ends; catches up anchored occurrence
});
test('only successful email in last 30 workspace days; paid/archived/inactive/cross-workspace records excluded',()=>{
  const paid={...kite,id:'paid',outstanding:0},archived={...kite,id:'archived',archived_at:'2026-10-20'},inactive={...kite,id:'inactive',client_is_active:false};
  a.equal(recent([paid,archived,inactive],[history(paid),history(archived),history(inactive)]).length,0);
  a.equal(recent([kite],[history(kite,{channel:'whatsapp'}),history(kite,{status:'failed'}),history(kite,{sent_at:'2026-09-25T09:00:00Z'})]).length,0);
  a.equal(recent([kite],[history(kite)], [{...rule,reminder_template:{...rule.reminder_template,workspace_id:'other'}}])[0].nextEligibleDate,null);
  a.equal(recent([kite],[history(kite,{sent_at:'2026-10-26T09:00:00Z'})]).length,0);
});
test('deduplicate last successful email; no rules or no email gives explicit unknown, not a made-up date',()=>{
  const rows=recent([kite],[history(kite,{sent_at:'2026-10-24T09:00:00Z'}),history(kite)],[]);
  a.equal(rows.length,1); a.equal(rows[0].lastContactAt,'2026-10-25T09:00:00Z'); a.equal(rows[0].nextEligibleDate,null);
  a.equal(recent([kite],[history(kite)],[rule],{clientEmailsByClientId:new Map()})[0].nextEligibleDate,null);
});
test('30-day contact window uses workspace dates and does not drop a contact with a missing due date',()=>{
  a.equal(recent([kite],[history(kite,{sent_at:'2026-09-25T23:30:00Z'})]).length,1); // Sep 26 in London
  const rows=recent([{...kite,due_date:''}],[history(kite)]);
  a.equal(rows.length,1);a.equal(rows[0].nextEligibleDate,null);
});
test('recent-contact section labels eligibility, separates currency amounts, links to existing history',()=>{
  const {RecentlyContacted}=load('app/[workspaceId]/actions/_components/RecentlyContacted.tsx');
  const html=render(h(RecentlyContacted,{workspaceId:WS,workspaceTimeZone:'Europe/London',contacts:recent([lumen,bright],[history(lumen),history(bright)])}));
  a.match(html,/Recently contacted/); a.match(html,/still outstanding/); a.match(html,/Last successful email/);
  a.match(html,/not scheduled|not a scheduled/); a.match(html,/tab=history/); a.match(html,/8,200/);
});

test('post-contact visibility survives the last action leaving the queue',()=>{
  const {DailyActionCenterView}=load('app/[workspaceId]/actions/_components/DailyActionCenterView.tsx');
  const {actionData}=require('./feedback-presentation-fixtures.cjs');
  const html=render(h(DailyActionCenterView,{workspaceId:WS,greeting:'Hello',pagination:{currentPage:1,totalPages:1,totalItems:0,pageSize:10},
    data:{...actionData,summary:{...actionData.summary,actionsTodayCount:0},collectionActions:[],recentContacts:recent([lumen],[history(lumen)])}}));
  a.match(html,/Recently contacted/); a.match(html,/8,200/); a.match(html,/lumen/);
});

test('recent-contact reads scope rules and invoice deliveries to authorized workspace and fail closed on query errors',async()=>{
  const reads=[];
  let failed=false;
  const supabase={from(table){const filters=[];const q={select(){return q},eq(k,v){filters.push([k,v]);return q},order(){return q},in(){return q},range(){
    reads.push({table,filters});
    a.ok(filters.some(([k,v])=>k==='workspace_id'&&v===WS));
    return Promise.resolve(failed?{data:null,error:{message:'synthetic failure'}}:{data:table==='reminder_rules'?[{...rule,reminder_templates:rule.reminder_template}]:[],error:null,count:table==='reminder_rules'?1:0});
  }};return q}};
  const {loadRecentCollectionContacts}=load('lib/actions/loadRecentCollectionContacts.ts');
  const params={workspaceId:WS,evaluationDate:TODAY,workspaceTimeZone:'Europe/London',invoices:[lumen],historyRows:[history(lumen)],clientEmailsByClientId:new Map([[lumen.id,'synthetic@example.invalid']])};
  a.equal((await loadRecentCollectionContacts(supabase,params)).contacts[0].nextEligibleDate,'2026-10-28');
  a.equal(reads.length,2); failed=true;
  await a.rejects(loadRecentCollectionContacts(supabase,params),/Incomplete dataset|Incomplete collection population|unavailable/);
});

test('shared default applies before Collections pagination and AR Focus truncation; history deep link opens history',()=>{
  const fs=require('node:fs');
  const collections=fs.readFileSync('app/[workspaceId]/collections/page.tsx','utf8');
  a.ok(collections.indexOf('.sort((a, b) => compareCollectionPriority')<collections.indexOf('rankedInvoices.slice('));
  a.match(collections,/\.eq\("workspace_id", workspaceId\)/);
  const dashboard=fs.readFileSync('app/[workspaceId]/dashboard/_utils/dataLoader.ts','utf8');
  a.match(dashboard,/\[\.\.\.arOverdueInvoices\]\s*\.sort\(compareCollectionPriority\)/);
  a.match(fs.readFileSync('app/[workspaceId]/reminders/page.tsx','utf8'),/defaultValue=\{resolvedSearchParams.tab === "history"/);
});

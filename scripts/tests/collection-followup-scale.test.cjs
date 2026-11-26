const {test}=require('node:test'),a=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const {load}=require('./feedback-presentation-fixtures.cjs');
const rows=Array.from({length:2049},(_,id)=>({id}));
test('complete population follows the exact count even under a 128-row API cap',async()=>{
 const {readCollectionPopulation}=load('lib/collections/readCollectionPopulation.ts');let queries=0;
 const result=await readCollectionPopulation(async(from,to)=>{queries++;return {data:rows.slice(from,Math.min(to+1,from+128)),error:null,count:rows.length}});
 a.equal(result.data.length,2049);a.equal(queries,17);a.equal(result.data.at(-1).id,2048);
});
test('missing count, partial failure and a changing population fail closed',async()=>{
 const {readCollectionPopulation}=load('lib/collections/readCollectionPopulation.ts');
 await a.rejects(readCollectionPopulation(async()=>({data:rows.slice(0,128),error:null,count:null})),/count/i);
 let i=0;await a.rejects(readCollectionPopulation(async()=>({data:rows.slice(0,128),error:null,count:++i===1?2049:2050})),/changed|count/i);
 i=0;await a.rejects(readCollectionPopulation(async()=>++i===1?{data:rows.slice(0,128),error:null,count:2049}:{data:null,error:{message:'fixture failure'},count:null}),/incomplete|failed/i);
});
function params(n){const invoices=Array.from({length:n},(_,i)=>({id:'inv'+i,invoice_number:'INV'+i,client_id:'c'+i,client_name:'Synthetic',due_date:'2026-08-01',outstanding:100+(i%5),total:100+(i%5),paid:0,currency:i%2?'GBP':'USD',overdue_days:85,is_overdue:true,base_status:'sent',display_status:'overdue',client_is_active:true,client_archived_at:null}));
 return {workspaceId:'synthetic',evaluationDate:'2026-10-25',workspaceTimeZone:'Europe/London',invoices,rules:[{id:'final',name:'Final',trigger_type:'after_due',offset_days:14,for_status:'any',is_enabled:true,template_id:'tpl',reminder_template:{id:'tpl',workspace_id:'synthetic',is_enabled:true}}],historyRows:invoices.map((inv,i)=>({invoice_id:inv.id,rule_id:null,status:'sent',channel:'email',sent_at:new Date(Date.UTC(2026,9,25,8,0,i)).toISOString()})),invoiceDeliveryRows:[],clientEmailsByClientId:new Map(invoices.map(i=>[i.client_id,'synthetic@example.invalid']))};}
test('representative projection bounds work to the visible page without losing the population',()=>{
 const domain=load('lib/reminders/getEligibleReminders.ts');let maximum=0;
 const {buildRecentCollectionContactPage}=load('lib/actions/recentCollectionContacts.ts',{'@/lib/reminders/getEligibleReminders':{...domain,buildEligibleReminderCandidates(p){maximum=Math.max(maximum,p.invoices.length);return domain.buildEligibleReminderCandidates(p);}}});
 const p=params(1000),t=performance.now();const result=buildRecentCollectionContactPage(p);const ms=performance.now()-t;
 console.log(JSON.stringify({projectionRows:result.contacts.length,ms:Math.round(ms),heapMB:Math.round(process.memoryUsage().heapUsed/1048576)}));
 a.equal(result.contacts.length,20);a.equal(result.pagination.totalItems,1000);a.ok(result.contacts.every(r=>r.nextEligibleDate==='2026-11-01'));
 a.equal(maximum,20,"projection work must stay bounded by the visible page");
});
module.exports={params};

test('currency groups survive every recent-contact page with no overlap or omission',()=>{
 const {selectRecentCollectionContactPage}=load('lib/actions/recentCollectionContacts.ts');
 const p=params(55),ids=[];let pages=0;
 for(let recentPage=1;recentPage<=8;recentPage++){
  const r=selectRecentCollectionContactPage({...p,recentPage,recentPageSize:7});pages=r.pagination.totalPages;
  a.equal(r.pagination.currentPage,recentPage);a.equal(r.pagination.totalItems,55);ids.push(...r.contacts.map(x=>x.id));
 }
 a.equal(pages,8);a.equal(new Set(ids).size,55);
 const all=selectRecentCollectionContactPage({...p,recentPageSize:1000}).contacts;
 a.equal(ids.join(','),Array.from(all,x=>x.id).join(','));
});
test('30 workspace calendar dates include the exact start boundary and exclude the preceding instant',()=>{
 const {selectRecentCollectionContactPage}=load('lib/actions/recentCollectionContacts.ts');const p=params(1);
 const row=p.historyRows[0];
 a.equal(selectRecentCollectionContactPage({...p,workspaceTimeZone:'Asia/Amman',historyRows:[{...row,sent_at:'2026-09-25T21:00:00Z'}]}).contacts.length,1);
 a.equal(selectRecentCollectionContactPage({...p,workspaceTimeZone:'Asia/Amman',historyRows:[{...row,sent_at:'2026-09-25T20:59:59Z'}]}).contacts.length,0);
});
test('no occurrence inside 90 days does not assert anything about persisted scheduling',()=>{
 const {buildRecentCollectionContactPage}=load('lib/actions/recentCollectionContacts.ts');const p=params(1);
 const r=buildRecentCollectionContactPage({...p,rules:[{...p.rules[0],offset_days:365}],historyRows:[...p.historyRows,{invoice_id:'inv0',rule_id:'final',status:'scheduled',channel:'email',sent_at:null,scheduled_at:'2027-07-31'}]});
 a.equal(r.contacts[0].nextEligibleDate,null);
});

test('90-day lookahead includes day 90 and does not invent a day-91 eligibility date',()=>{
 const {buildRecentCollectionContactPage}=load('lib/actions/recentCollectionContacts.ts');const p=params(1);
 const on90=buildRecentCollectionContactPage({...p,rules:[{...p.rules[0],offset_days:175}]});
 const on91=buildRecentCollectionContactPage({...p,rules:[{...p.rules[0],offset_days:176}]});
 a.equal(on90.contacts[0].nextEligibleDate,'2027-01-23');a.equal(on91.contacts[0].nextEligibleDate,null);
});

test('stable counts do not conceal overlapping pages or rows without identity',async()=>{
 const {readCollectionPopulation}=load('lib/collections/readCollectionPopulation.ts');
 await a.rejects(readCollectionPopulation(async()=>({data:[{id:'repeated'}],error:null,count:2}),1),/overlapping IDs/i);
 await a.rejects(readCollectionPopulation(async()=>({data:[{value:1}],error:null,count:1})),/stable ID/i);
});

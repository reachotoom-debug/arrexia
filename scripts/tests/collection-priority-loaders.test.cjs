// Actual server loaders/components with fake workspace-scoped reads; no network or database.
const {test}=require('node:test'),a=require('node:assert/strict');
const {load,h,renderToStaticMarkup:render}=require('./feedback-presentation-fixtures.cjs');
const WS='northbeam-synthetic',TODAY='2026-10-25';
function fixture(){
  const rows=Array.from({length:11},(_,i)=>({id:'kite-'+i,workspace_id:WS,invoice_number:'KITE-'+i,client_id:'kite',client_name:'Synthetic Kite',
    outstanding:180,total:180,paid:0,currency:'GBP',due_date:'2026-08-19',issue_date:'2026-07-19',base_status:'sent',display_status:'overdue',
    is_overdue:true,overdue_days:67,risk_level:'high',client_is_active:true,client_archived_at:null,archived_at:null}));
  rows.push({...rows[0],id:'zz-brightwave',invoice_number:'INV-0114',client_id:'bright',client_name:'Synthetic Brightwave',outstanding:48000,total:48000,overdue_days:35,due_date:'2026-09-20'});
  rows.push({...rows[0],id:'zz-other-workspace',workspace_id:'other',outstanding:999999,client_name:'PRIVATE_OTHER_WORKSPACE'});
  const reads=[];
  const tables={invoices_view:rows,settings:[{workspace_id:WS,timezone:'Europe/London',default_currency:'GBP',auto_send_reminders:false}],workspaces:[{id:WS,name:'Synthetic Northbeam'}],
    clients:[{id:'kite',workspace_id:WS,email:'synthetic@example.invalid',is_active:true,archived_at:null},{id:'bright',workspace_id:WS,email:'synthetic@example.invalid',is_active:true,archived_at:null}],
    reminders:[{id:'contact',workspace_id:WS,invoice_id:'zz-brightwave',rule_id:null,status:'sent',channel:'email',sent_at:'2026-10-25T09:00:00Z'}],
    reminder_rules:[],invoice_delivery_logs:[]};
  const supabase={from(table){a.ok(table in tables,table);let filters=[],order=null,single=false,range=null;const q={
    select(){return q},eq(k,v){filters.push(r=>r[k]===v);return q},gt(k,v){filters.push(r=>r[k]>v);return q},gte(k,v){filters.push(r=>r[k]>=v);return q},lte(k,v){filters.push(r=>r[k]<=v);return q},is(k,v){filters.push(r=>(r[k]??null)===v);return q},
    not(k,op,v){a.equal(op,'is');filters.push(r=>(r[k]??null)!==v);return q},in(k,v){filters.push(r=>v.includes(r[k]));return q},
    order(k){order=k;return q},range(start,end){range=[start,end];return q},maybeSingle(){single=true;return q},
    then(resolve,reject){let data=tables[table].filter(r=>filters.every(f=>f(r)));const count=data.length;
      reads.push({table,ids:data.map(r=>r.id)});if(order)data.sort((x,y)=>String(x[order]).localeCompare(String(y[order])));
      if(range)data=data.slice(range[0],range[1]+1);return Promise.resolve({data:single?data[0]??null:data,error:null,count}).then(resolve,reject);}
  };return q}};
  return {supabase,reads};
}
test('Action Center loader retains successful contact outside today queue and never includes another workspace',async()=>{
  const f=fixture(),pure=load('lib/reminders/getEligibleReminders.ts');
  const {getDailyActionCenterData}=load('lib/actions/getDailyActionCenterData.ts',{
    '@/lib/supabase/server':{supabaseServer:async()=>f.supabase},
    '@/lib/reminders/getEligibleReminders':{...pure,getEligibleReminders:async()=>[]},
    '@/lib/datetime/workspaceCalendar':{resolveWorkspaceEvaluationDate:()=>TODAY},
  });
  const result=await getDailyActionCenterData(WS);
  a.equal(result.collectionActions.length,0);a.equal(result.recentContacts.length,1);
  a.equal(result.recentContacts[0].id,'zz-brightwave');a.equal(result.recentContacts[0].outstanding,48000);
  a.equal(result.recentContacts[0].nextEligibleDate,null);
  a.ok(f.reads.filter(r=>r.table==='invoices_view').every(r=>!r.ids.includes('zz-other-workspace')));
});
test('Collections ranks complete aging-filtered population before pagination, retaining workspace scope',async()=>{
  const f=fixture();let authorized=null;
  const Page=load('app/[workspaceId]/collections/page.tsx',{
    '@/lib/auth/server':{requireWorkspace:async id=>{authorized=id}},
    '@/lib/supabase/server':{supabaseServer:async()=>f.supabase},
    '@/lib/settings/loadSettings':{loadWorkspaceTimeZone:async()=> 'Europe/London'},
    '@/lib/datetime/workspaceCalendar':{resolveWorkspaceEvaluationDate:()=>TODAY},
    '@/lib/branding/loadCustomerFacingBusinessName':{loadCustomerFacingBusinessName:async()=> 'Synthetic Northbeam'},
    '../_components/ExportCsvButton':{ExportCsvButton:()=>null},
    './_components/CollectionsPortfolioActionCell':{CollectionsPortfolioActionCell:()=>h('span',null,'Fake delivery disabled')},
  }).default;
  const first=render(await Page({params:Promise.resolve({workspaceId:WS}),searchParams:Promise.resolve({})}));
  a.equal(authorized,WS);a.doesNotMatch(first,/Unable to load collections|PRIVATE_OTHER_WORKSPACE/);
  a.ok(first.indexOf('INV-0114')<first.indexOf('KITE-'));a.match(first,/Escalate/);a.match(first,/Grouped by currency/);
  const second=render(await Page({params:Promise.resolve({workspaceId:WS}),searchParams:Promise.resolve({page:'2'})}));
  a.doesNotMatch(second,/INV-0114/);a.match(second,/KITE-/);
  const medium=render(await Page({params:Promise.resolve({workspaceId:WS}),searchParams:Promise.resolve({risk:'medium'})}));
  a.match(medium,/Saved priority links now select overdue aging bands using days only/);
  a.match(medium,/INV-0114|15–59 days overdue/);a.doesNotMatch(medium,/KITE-/);
  const oldest=render(await Page({params:Promise.resolve({workspaceId:WS}),searchParams:Promise.resolve({risk:'high'})}));
  a.match(oldest,/KITE-|60\+ days overdue/);a.doesNotMatch(oldest,/INV-0114|PRIVATE_OTHER_WORKSPACE/);
});

// Real sending functions and resolver; fake database, PDF and outbound providers.
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createRequire}=require('node:module'),path=require('node:path');
const deps=createRequire(path.resolve('package.json')),ts=deps('typescript');
const quiet={log(){},info(){},debug(){},warn(){},error(){}};
function load(file,stubs={}){const module={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{module,exports:module.exports,require:n=>n in stubs?stubs[n]:deps(n),console:quiet,Buffer,URL,Date,process,setTimeout:(fn,ms)=>{const t=setTimeout(fn,ms);t.unref();return t;},clearTimeout},{filename:file});return module.exports;}
const w='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002';
function fixture(workspace=w,provider='resend',privacy){
 const f={workspace,provider,sends:[],claims:new Set(),routeCalls:[],routeFail:false,addresses:{[w]:'one@example.test',[other]:'two@example.test'},history:[]};
 const admin={rpc:async(name,input)=>{a.equal(name,'rpc_customer_reply_address');f.routeCalls.push(input);if(f.routeFail)return {data:null,error:{message:'PRIVATE'}};return {data:{workspace_id:input.p_workspace,address:f.addresses[input.p_workspace]},error:null};}};
 const routing=load('lib/email/customerReply.server.ts',{'server-only':{},'@/lib/supabase/admin':{supabaseAdmin:()=>admin}});
 f.db={rpc:async(name,input)=>{a.equal(name,'claim_reminder_delivery');const key=input.p_workspace_id+input.p_invoice_id;if(f.claims.has(key))return {data:false,error:null};f.claims.add(key);return {data:true,error:null};},from(table){
  let inserted=false,query={};const chain={select(){return chain;},eq(k,v){query[k]=v;return chain;},is(){return chain;},gt(){return chain;},order(){return chain;},insert(row){inserted=true;f.history.push(row);return chain;},
   result(){if(inserted)return {data:{id:'history'},error:null};let data=table==='invoices'||table==='invoices_view'?{id:'invoice',workspace_id:workspace,organization_id:'org',client_id:'client',invoice_number:'INV-TEST',base_status:'sent',status:'sent',due_date:'2026-10-01',issue_date:'2026-09-01',total:100,amount:100,paid:0,outstanding:100,currency:'USD',clients:{id:'client',name:'Synthetic',email:'customer@example.test'}}
   :table==='clients'?{id:'client',name:'Synthetic',email:'customer@example.test',is_active:true,archived_at:null,...f.clientCopy}
   :table==='settings'?{timezone:'UTC',email_provider:provider,payment_other_instructions:f.paymentInstructions}
   :table==='workspaces'?{name:'Synthetic'}
   :table==='workspace_email_settings'?{smtp_host:'smtp.example.invalid',smtp_port:587,from_email:'custom@example.test',from_name:'Custom workspace',use_tls:true}:[];
   if((table==='invoices'||table==='invoices_view')&&query.workspace_id!==workspace)data=null;
   if (data && table==='invoices' && privacy) Object.assign(data,{notes:'Customer note 18',private_note:privacy.marker});
   return {data,error:null};},
   async single(){return chain.result();},async maybeSingle(){return chain.result();},then(resolve,reject){return Promise.resolve(chain.result()).then(resolve,reject);}};return chain;}};
 const stubs={
  '@/lib/supabase/server':{supabaseServer:async()=>f.db},
  '@/lib/email/customerReply.server':routing,
  '@/lib/email/sendEmail':{resolveEmailProvider:()=>provider,sendEmail:async input=>{f.sends.push(input);return {success:true,messageId:'fake-id'};}},
  '@/lib/audit/log':{logAuditEvent:async()=>{}},
  '@/lib/billing/entitlementGuard':{assertManualReminderQuotaAvailable:async()=>{},assertAutomatedReminderExecutionEntitlement:async()=>({ok:true}),reserveManualEmailReminderSlot:async()=>null,reserveAutomatedReminderSlot:async()=>({ok:true,reservation:null}),releaseTrialUsageReservation:async()=>{},finalizeTrialUsageReservation:async()=>{}},
  '@/lib/workspaces/getWorkspaceOrganizationId':{getWorkspaceOrganizationId:async()=> 'org'},
  '@/lib/invoices/ensurePublicAccessToken':{ensurePublicInvoiceUrl:async()=> 'https://example.invalid/invoice'},
  '@/lib/reminders/ruleTemplate':{resolveGenericManualTemplate:async()=>({resolvedTemplateId:null,templateData:null}),fetchRuleBoundTemplate:async()=>({ok:true,template:{subject:'Fixture',body:f.templateBody ?? 'Fixture reminder'},rule:{trigger_type:'after_due',offset_days:1},reminderTemplateId:'template',logTemplateId:'template'})},
  '@/lib/reminders/ruleOccurrenceGuard':{checkRuleOccurrenceDuplicateBeforeSend:async()=>({blocked:false,scheduledDate:'2026-11-05'}),loadRuleOccurrenceHistory:async()=>[]},
  nodemailer:{createTransport:()=>({sendMail:async input=>{f.sends.push(input);return {messageId:'fake-smtp'};}})},
  './pdf':{generateInvoicePdf:privacy?.renderPdf ?? (async()=>Buffer.from('fake pdf'))},
  '@/app/[workspaceId]/invoices/_utils/branding':{buildInvoiceBranding:()=>({fromName:'Synthetic',logoUrl:null})},
  '@/lib/invoices/hydratePrintableInvoice':privacy?.hydrate ?? {hydratePrintableInvoice:()=>({})},
 };
 f.invoice=load('lib/invoices/send-email.ts',stubs).sendInvoiceEmail;
 f.reminder=load('lib/reminders/send.ts',stubs).sendReminderForInvoice;
 return f;
}
test('reminder email copy uses the contact, then company, then a neutral greeting',async()=>{
  for (const [name, company, greeting] of [
    ['  Sam & Lee  ', 'Example Ltd', 'Hello Sam & Lee,'],
    ['  ', '  Example Ltd  ', 'Hello Example Ltd,'],
    ['  ', null, 'Hello,'],
  ]) {
    const f = fixture();
    f.clientCopy = {name, company};
    f.paymentInstructions = '  Use invoice <INV-TEST> as the reference.\r\n\r\n\r\nInclude A & B.  ';
    const result = await f.reminder({workspaceId:w,invoiceId:'invoice',supabase:f.db});
    a.equal(result.status, 'sent');
    const [{html, text}] = f.sends;
    a.ok(text.includes(greeting));
    a.ok(html.includes(greeting.replace('&', '&amp;')));
    a.ok(text.includes('Payment instructions\nUse invoice <INV-TEST> as the reference.\n\n\nInclude A & B.'));
    a.ok(html.includes('Use invoice &lt;INV-TEST&gt; as the reference.<br /><br /><br />Include A &amp; B.'));
  }
});
test('reminder email copy preserves rule template content over SMTP',async()=>{
  const marker = 'PRIVATE-COLLECTION-20-FIXTURE';
  const f = fixture(w, 'smtp', {marker});
  f.clientCopy = {name:'Sam', company:'Example Ltd'};
  f.templateBody = 'Dear {{client_name}},\n\nCustom reminder for {{invoice_number}}.';
  f.paymentInstructions = 'Use the invoice number as your reference.';
  const result = await f.reminder({
    workspaceId:w, invoiceId:'invoice', source:'auto_cron', ruleId:'rule', supabase:f.db,
  });
  a.equal(result.status, 'sent');
  a.equal(f.sends.length, 1);
  const [{html, text, replyTo}] = f.sends;
  a.equal(replyTo, f.addresses[w]);
  for (const body of [html, text]) {
    a.match(body, /Hello Sam,/);
    a.match(body, /Custom reminder for #?INV-TEST\./);
    a.match(body, /Use the invoice number as your reference\./);
    a.doesNotMatch(body, /Dear Sam|PRIVATE-COLLECTION-20-FIXTURE/);
    a.doesNotMatch(body, /at your earliest convenience/);
  }
});
test('neutral fallback reaches fake delivery for an overdue invoice',async()=>{
  const f = fixture();
  const result = await f.reminder({workspaceId:w,invoiceId:'invoice',supabase:f.db});
  a.equal(result.status, 'sent');
  const [{html, text, replyTo}] = f.sends;
  a.equal(replyTo, f.addresses[w]);
  for (const body of [html, text]) {
    a.match(body, /invoice #INV-TEST is \d+ days? overdue/i);
    a.doesNotMatch(body, /friendly reminder|earliest convenience/);
  }
});
test('reminder email copy omits blank payment instructions',async()=>{
  const f = fixture();
  f.paymentInstructions = ' \r\n ';
  const result = await f.reminder({workspaceId:w,invoiceId:'invoice',supabase:f.db});
  a.equal(result.status, 'sent');
  const [{html, text}] = f.sends;
  a.doesNotMatch(html, /Payment instructions/i);
  a.doesNotMatch(text, /Payment instructions/i);
});
test('actual invoice sender scopes routing to its loaded workspace; lookup failure prevents provider',async()=>{
 for(const workspace of [w,other]){const f=fixture(workspace);a.equal((await f.invoice({workspaceId:workspace,invoiceId:'invoice',toEmail:'customer@example.test'})).success,true);a.equal(f.sends[0].replyTo,f.addresses[workspace]);a.equal(f.sends[0].category,'invoice');
 f.sends=[];f.routeFail=true;a.equal((await f.invoice({workspaceId:workspace,invoiceId:'invoice',toEmail:'customer@example.test'})).success,false);a.equal(f.sends.length,0);
 const before=f.routeCalls.length;await f.invoice({workspaceId:workspace===w?other:w,invoiceId:'invoice',toEmail:'customer@example.test'});a.equal(f.routeCalls.length,before);}
});
test('actual manual/automatic Resend and custom SMTP reminders use active workspace replies',async()=>{
 for(const workspace of [w,other])for(const provider of ['resend','smtp'])for(const source of ['manual','auto_cron']){const f=fixture(workspace,provider);const result=await f.reminder({workspaceId:workspace,invoiceId:'invoice',source,ruleId:source==='auto_cron'?'rule':null,supabase:f.db});a.equal(result.status,'sent',JSON.stringify(result));a.equal(f.sends.length,1);a.equal(f.sends[0].replyTo,f.addresses[workspace]);if(provider==='smtp')a.equal(f.sends[0].from,'Custom workspace <custom@example.test>');else a.equal(f.sends[0].category,'reminder');}
});
test('failed routing leaves no permanent claim; retry may send once, changed routing cannot replay attempt',async()=>{
 for(const provider of ['resend','smtp']){const f=fixture(w,provider),input={workspaceId:w,invoiceId:'invoice',supabase:f.db};f.routeFail=true;const result=await f.reminder(input);a.equal(result.status,'failed');a.match(result.errorMessage,/reply routing/);a.equal(f.sends.length,0);a.equal(f.claims.size,0);
 f.routeFail=false;a.equal((await f.reminder(input)).status,'sent');const sent=JSON.stringify(f.sends[0]);f.addresses[w]='replacement@example.test';a.equal((await f.reminder(input)).skipReason,'delivery_already_claimed');a.equal(f.sends.length,1);a.equal(JSON.stringify(f.sends[0]),sent);}
});
test('explicitly missing active destination preserves invoice and reminder fallbacks',async()=>{
 const f=fixture();f.addresses[w]=null;await f.invoice({workspaceId:w,invoiceId:'invoice',toEmail:'customer@example.test'});await f.reminder({workspaceId:w,invoiceId:'invoice',supabase:f.db});a.equal(f.sends[0].replyTo,'billing@arrexia.app');a.equal(f.sends[1].replyTo,'collections@arrexia.app');
});

test('private collection marker stays out of rendered PDF and captured emails', async (t) => {
 const marker='PRIVATECOLLECTION18ZXQ947';
 const fontDirectory=path.join(process.env.WINDIR || 'C:/Windows','Fonts');
 t.mock.method(globalThis,'fetch',async url=>{
   a.match(String(url),/^https:\/\/cdn\.jsdelivr\.net\/fontsource\/fonts\/inter@5\.2\.5\/latin-\d+-normal\.ttf$/);
   return new Response(fs.readFileSync(path.join(fontDirectory,String(url).includes('-700-')?'arialbd.ttf':'arial.ttf')));
 });
 const { generateInvoicePdf }=await import('../../lib/invoices/pdf.tsx');
 const hydrate=await import('../../lib/invoices/hydratePrintableInvoice.ts');
 let pdf;
 const f=fixture(w,'resend',{marker,hydrate,renderPdf:async invoice=>{
   a.equal(invoice.notes,'Customer note 18');
   a.ok(!JSON.stringify(invoice).includes(marker));
   pdf=await generateInvoicePdf(invoice);
   return pdf;
 }});
 a.equal((await f.invoice({workspaceId:w,invoiceId:'invoice',toEmail:'customer@example.test'})).success,true);
 a.equal((await f.reminder({workspaceId:w,invoiceId:'invoice',supabase:f.db})).status,'sent');
 a.equal(f.sends.length,2);
 for (const message of f.sends) {
   a.ok(!JSON.stringify(message).includes(marker));
 }
 a.match(f.sends[0].text,/Customer note 18/);
 const text=require('node:child_process').execFileSync('python',['-c',
   'import io,sys; from pypdf import PdfReader; sys.stdout.buffer.write("\\n".join(p.extract_text() for p in PdfReader(io.BytesIO(sys.stdin.buffer.read())).pages).encode())'],
   {input:pdf,encoding:'utf8'});
 a.match(text,/Customer note 18/);
 a.ok(!text.includes(marker));
});

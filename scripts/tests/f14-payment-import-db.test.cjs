// Explicit fresh native PostgreSQL cluster only; never loads .env or application URLs.
// node scripts/tests/f14-payment-import-db.test.cjs [--baseline] <existing-pg-bin> <schema-only-input.sql> <artifact-parent>
const {reviewedImporterBody,preserveCapturedBodies,reconstructReviewedBaseline}=require('./f14-reviewed-baseline.cjs');
const fs=require('node:fs');
const path=require('node:path');
const cp=require('node:child_process');
const net=require('node:net');
const crypto=require('node:crypto');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const ts=require('typescript');
const scenarios=require('./f14-payment-import-cases.cjs');
const october=require('./financial-security-migration-set.cjs');
const args=process.argv.slice(2),baseline=args[0]==='--baseline';if(baseline)args.shift();
assert.equal(args.length,3,'Provide explicit installed PG binaries, schema-only input and artifact parent');
const [bin,schemaPath,parent]=args.map(p=>fs.realpathSync(p));
const root=fs.mkdtempSync(path.join(parent,'f14-regression-'));
const data=path.join(root,'data'),database='f14_'+crypto.randomUUID().replaceAll('-','');
const migration='supabase/migrations/20261028120000_payment_import_rejected_row_capacity.sql';
const importer='supabase/migrations/20260826120000_rpc_import_payments_lifecycle_hardening.sql';
const env={};for(const key of ['SystemRoot','WINDIR','SystemDrive','COMSPEC','PATH','Path','PATHEXT','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA'])if(process.env[key]!==undefined)env[key]=process.env[key];
env.PGPASSFILE='NUL';env.PGSERVICEFILE='NUL';env.PGCONNECT_TIMEOUT='5';
const exe=n=>path.join(bin,n+'.exe');
const run=(name,argv,input)=>cp.execFileSync(exe(name),argv,{input,encoding:'utf8',env,windowsHide:true,stdio:name==='pg_ctl'?'ignore':'pipe',timeout:120000,maxBuffer:16*1024*1024});
const q=x=>"'"+String(x).replaceAll("'","''")+"'";
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const read=p=>fs.readFileSync(p,'utf8');
const definition=source=>source.match(/CREATE OR REPLACE FUNCTION public\.rpc_import_payments\([\s\S]*?\nEND;\r?\n\$\$;/)?.[0];
const result={baseline,root,data,database,host:'127.0.0.1',cases:[],errors:[],appliedOctober:[],sources:{},phase:'preflight',started:false};
let port,started=false;
const sql=(input,db=database)=>run('psql',['-X','-q','-h','127.0.0.1','-p',String(port),'-U','postgres','-d',db,'-v','ON_ERROR_STOP=1','-At'],preserveCapturedBodies(input)).trim();
const json=input=>JSON.parse(sql(input));
const actor="SET LOCAL ROLE service_role; SET LOCAL request.jwt.claim.role='service_role';";
const previewExports={};
vm.runInNewContext(ts.transpileModule(read('lib/payments/paymentImportOverpay.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{exports:previewExports});
const choosePort=()=>new Promise((resolve,reject)=>{const server=net.createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const value=server.address().port;server.close(()=>resolve(value));});});

(async()=>{
 try {
  assert.equal(fs.existsSync(data),false,'Never reuse a cluster');
  for(const name of ['initdb','pg_ctl','psql','postgres','pg_controldata'])assert.ok(fs.existsSync(exe(name)));
  const schema=read(schemaPath),oldDefinition=definition(read(importer));
  assert.ok(oldDefinition&&schema.replaceAll('\r\n','\n').includes(oldDefinition.replaceAll('\r\n','\n')));
  assert.doesNotMatch(schema,/^-- Data for Name:|^COPY .*FROM stdin;|^INSERT INTO /m);
  assert.doesNotMatch(schema,/^CREATE (EXTENSION|FOREIGN TABLE|EVENT TRIGGER)/m);
  if(!baseline)assert.ok(fs.existsSync(migration));
  result.sources={schemaInputSha256:sha(schema),oldImporterSha256:sha(oldDefinition),previewSha256:sha(read('lib/payments/paymentImportOverpay.ts'))};
  port=await choosePort();result.port=port;
  console.log(JSON.stringify({stage:'before-initialization',root,data,database,port,host:'127.0.0.1',container:null,volume:'new native cluster directory',existingResourceReused:false,externalProviders:false}));
  result.phase='initialize';run('initdb',['-D',data,'-U','postgres','-A','trust','--no-locale','-E','UTF8']);
  result.systemIdentifier=run('pg_controldata',['-D',data]).match(/Database system identifier:\s*(\d+)/)?.[1];assert.ok(result.systemIdentifier);
  result.phase='start';run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-p ${port} -h 127.0.0.1 -c shared_preload_libraries= -c max_worker_processes=0 -c max_logical_replication_workers=0 -c archive_mode=off`,'-w','start']);started=true;result.started=true;
  const pid=read(path.join(data,'postmaster.pid')).split(/\r?\n/);
  assert.equal(fs.realpathSync(pid[1]),fs.realpathSync(data));assert.equal(Number(pid[3]),port);result.pid=Number(pid[0]);
  console.log(JSON.stringify({stage:'identity-before-first-connection',data:pid[1],port,pid:result.pid,systemIdentifier:result.systemIdentifier}));
  result.phase='create-new-database';sql(`CREATE DATABASE ${database} TEMPLATE template0;`,'postgres');
  result.phase='schema-only-snapshot';sql(schema);
  // Explicitly reviewed prerequisites for the October boundary checks; no historical chain replay.
  for(const file of ['20260728000000_rpc_create_invoice_with_items.sql','20260825130000_rpc_update_invoice_paid_floor_guard.sql']){
    const source=read('supabase/migrations/'+file);sql(source.replace(/^SELECT pg_notify\([^\n]*\);\r?$/gm,''));result.sources[file]=sha(source);
  }
  result.phase='eight-october-protections';
  for(const file of october){const source=read('supabase/migrations/'+file);sql(source);result.appliedOctober.push(file);result.sources[file]=sha(source);}
  result.phase='reviewed-production-baseline';
  reconstructReviewedBaseline({sql,json,result,read});
  if(!baseline){result.phase='new-forward-migration';sql(read(migration));result.sources.newMigrationSha256=sha(read(migration));}
  result.phase='verify-catalog-before-cases';
  result.identity=json(`SELECT json_build_object('database',current_database(),'directory',current_setting('data_directory'),'address',inet_server_addr(),'port',inet_server_port(),'version',version(),'preload',current_setting('shared_preload_libraries'),'workerLimit',current_setting('max_worker_processes'),'extensions',(SELECT json_agg(extname) FROM pg_extension),'foreignServers',(SELECT count(*) FROM pg_foreign_server));`);
  assert.equal(result.identity.database,database);assert.equal(fs.realpathSync(result.identity.directory),fs.realpathSync(data));assert.equal(result.identity.address,'127.0.0.1');assert.equal(result.identity.port,port);assert.deepEqual(result.identity.extensions,['plpgsql']);assert.equal(result.identity.foreignServers,0);assert.equal(result.identity.workerLimit,'0');assert.equal(result.identity.preload,'');
  result.security=json(`SELECT json_build_object('owner',(SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure),'securityDefiner',(SELECT prosecdef FROM pg_proc WHERE oid='public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure),'searchPath',(SELECT proconfig FROM pg_proc WHERE oid='public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure),'serviceExecute',has_function_privilege('service_role','public.rpc_import_payments(uuid,jsonb,boolean)','EXECUTE'),'authenticatedExecute',has_function_privilege('authenticated','public.rpc_import_payments(uuid,jsonb,boolean)','EXECUTE'),'anonExecute',has_function_privilege('anon','public.rpc_import_payments(uuid,jsonb,boolean)','EXECUTE'),'serviceBypassRls',(SELECT rolbypassrls FROM pg_roles WHERE rolname='service_role'),'paymentRls',(SELECT relrowsecurity FROM pg_class WHERE oid='payments'::regclass),'fenceCount',(SELECT count(*) FROM pg_policy WHERE polname='financial_workspace_member_fence'),'authPaymentInsert',has_table_privilege('authenticated','payments','INSERT'),'authPaymentAmountUpdate',has_column_privilege('authenticated','payments','amount','UPDATE'),'authInvoiceAmountUpdate',has_column_privilege('authenticated','invoices','amount','UPDATE'),'invoiceStatusTrigger',(SELECT count(*) FROM pg_trigger WHERE tgname='invoice_direct_status_transition' AND tgenabled='O'),'viewsInvoker',(SELECT bool_and(reloptions @> ARRAY['security_invoker=true']) FROM pg_class WHERE oid IN ('invoices_view'::regclass,'payments_view'::regclass)));`);
  assert.equal(result.security.owner,'postgres');assert.equal(result.security.securityDefiner,true);assert.deepEqual(result.security.searchPath,['search_path=public']);
  for(const key of ['serviceExecute','serviceBypassRls','paymentRls','viewsInvoker'])assert.equal(result.security[key],true,key);
  for(const key of ['authenticatedExecute','anonExecute','authPaymentInsert','authPaymentAmountUpdate','authInvoiceAmountUpdate'])assert.equal(result.security[key],false,key);
  assert.equal(result.security.fenceCount,7);assert.equal(result.security.invoiceStatusTrigger,1);
  const loadedBody=json(`SELECT json_build_object('body',prosrc) FROM pg_proc WHERE oid='public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure;`).body.trim();
  const sourceBody=definition(baseline?read(importer):read(migration)).split('AS $$')[1].replace(/\n\$\$;$/,'');
  const expectedBody=(baseline?reviewedImporterBody(sourceBody):sourceBody).trim();
  assert.equal(loadedBody.replaceAll('\r\n','\n'),expectedBody.replaceAll('\r\n','\n'));result.loadedImporterBodySha256=sha(loadedBody);
  result.paymentSchema=json(`SELECT json_build_object('columns',(SELECT json_agg(json_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'notNull',a.attnotnull,'generated',a.attgenerated,'expression',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid='payments'::regclass AND a.attnum>0 AND NOT a.attisdropped),'constraints',(SELECT json_agg(pg_get_constraintdef(oid)) FROM pg_constraint WHERE conrelid='payments'::regclass),'indexes',(SELECT json_agg(indexdef) FROM pg_indexes WHERE schemaname='public' AND tablename='payments'),'triggers',(SELECT json_agg(json_build_object('name',tgname,'enabled',tgenabled,'definition',pg_get_triggerdef(oid),'function',pg_get_functiondef(tgfoid))) FROM pg_trigger WHERE tgrelid='payments'::regclass AND NOT tgisinternal));`);
  assert.equal(result.paymentSchema.triggers.length,3);assert.ok(result.paymentSchema.triggers.every(t=>t.enabled==='O'));
  const netColumn=result.paymentSchema.columns.find(c=>c.name==='net_amount');assert.equal(netColumn.generated,'s');assert.equal(netColumn.expression,'(amount - transaction_fee)');
  sql(`DO $check$ DECLARE t record; n bigint; BEGIN FOR t IN SELECT schemaname,tablename FROM pg_tables WHERE schemaname='public' LOOP EXECUTE format('SELECT count(*) FROM %I.%I',t.schemaname,t.tablename) INTO n; IF n<>0 THEN RAISE EXCEPTION 'Expected empty synthetic schema'; END IF; END LOOP; END $check$;`);
  result.executionRole=JSON.parse(sql(`BEGIN; ${actor} SELECT json_build_object('currentUser',current_user,'jwtRole',auth.role()); ROLLBACK;`));assert.equal(result.executionRole.currentUser,'service_role');assert.equal(result.executionRole.jwtRole,'service_role');
  // Fault injection is explicitly NOT a production constraint. It tests the row subtransaction.
  sql(`ALTER TABLE payments ADD CONSTRAINT f14_injected_write_failure CHECK (notes IS DISTINCT FROM 'F14-force-write-failure');`);
  result.faultInjection="fixture-only CHECK notes IS DISTINCT FROM 'F14-force-write-failure'";
  const org=crypto.randomUUID(),workspace=crypto.randomUUID(),client=crypto.randomUUID();
  sql(`BEGIN; INSERT INTO organizations(id,name) VALUES ('${org}','F14 synthetic organization'); INSERT INTO workspaces(id,name,organization_id) VALUES ('${workspace}','F14 synthetic workspace','${org}'); INSERT INTO workspace_plans(workspace_id,plan,invoice_limit_monthly,client_limit) VALUES ('${workspace}','business',1000,1000); INSERT INTO workspace_subscriptions(workspace_id,status,plan,payment_provider,current_period_starts_at,current_period_ends_at) VALUES ('${workspace}','active','business','manual',now()-interval '1 day',now()+interval '30 days'); INSERT INTO settings(workspace_id,timezone,default_currency,auto_send_reminders) VALUES ('${workspace}','UTC','USD',false); INSERT INTO clients(id,workspace_id,organization_id,name,currency,email,is_active) VALUES ('${client}','${workspace}','${org}','Synthetic client','USD','f14@example.invalid',true); COMMIT;`);
  console.log(JSON.stringify({stage:'schema-and-role-verified',identity:result.identity,security:result.security,executionRole:result.executionRole,october:result.appliedOctober}));
  for(const [index,scenario] of scenarios.entries()){
    const main=crypto.randomUUID(),other=crypto.randomUUID(),prefix=`F14-${index+1}-`,mainNumber=prefix+'MAIN',otherNumber=prefix+'OTHER';
    const invoiceSql=(id,number)=>`INSERT INTO invoices(id,workspace_id,organization_id,client_id,invoice_number,amount,subtotal,currency,issue_date,due_date,status) VALUES ('${id}','${workspace}','${org}','${client}','${number}',100,100,'USD','2026-10-01','2026-10-15','sent'); INSERT INTO invoice_items(organization_id,invoice_id,name,quantity,unit_price) VALUES ('${org}','${id}','Synthetic line',1,100);`;
    sql(`BEGIN; ${invoiceSql(main,mainNumber)} ${invoiceSql(other,otherNumber)} INSERT INTO payments(workspace_id,organization_id,invoice_id,client_id,amount,transaction_fee,currency,payment_date,status,transaction_id) VALUES ('${workspace}','${org}','${main}','${client}',60,0,'USD','2026-10-15','completed','${prefix}A'); COMMIT;`);
    const state=()=>json(`SELECT json_build_object('main',(SELECT json_build_object('total',total,'paid',paid,'outstanding',outstanding,'signed',total-paid,'status',display_status) FROM invoices_view WHERE id='${main}'),'other',(SELECT json_build_object('paid',paid,'outstanding',outstanding) FROM invoices_view WHERE id='${other}'),'payments',(SELECT json_agg(json_build_object('reference',transaction_id,'amount',amount,'fee',transaction_fee,'net',net_amount,'invoice',invoice_id,'status',status) ORDER BY transaction_id) FROM payments WHERE invoice_id IN ('${main}','${other}')));`);
    const observed={name:scenario.name,before:state(),committed:false};result.cases.push(observed);
    assert.equal(observed.before.main.paid,60);assert.equal(observed.before.main.outstanding,40);
    const payload=scenario.rows.map((r,i)=>({rowId:String(i),invoice_number:r.invoice==='other'?otherNumber:mainNumber,amount:r.amount,currency:'USD',payment_date:'2026-10-28',method:'bank_transfer',status:'completed',transaction_id:prefix+r.ref,notes:r.fault?'F14-force-write-failure':null}));
    const previewRows=scenario.rows.map((r,i)=>({rowId:String(i),invoiceId:r.invoice==='other'?other:main,invoiceNumber:r.invoice==='other'?otherNumber:mainNumber,amount:r.amount,status:'completed',transactionId:prefix+r.ref,isUpdate:r.ref==='A'}));
    const previewFor=rows=>previewExports.validatePaymentImportBatchOverpay({rows,invoices:new Map([[main,{invoiceId:main,invoiceNumber:mainNumber,total:100,outstanding:40}],[other,{invoiceId:other,invoiceNumber:otherNumber,total:100,outstanding:100}]]),existingPayments:new Map([[prefix+'A',{transactionId:prefix+'A',invoiceId:main,amount:60,status:'completed'}]])});
    observed.previewFailed=Array.from(previewFor(previewRows).keys(),Number);
    // A preview cannot predict the injected database CHECK or its downstream effects.
    // Once that execution failure is known, removing its provisional row must agree.
    observed.previewAfterKnownFaultFailed=Array.from(previewFor(previewRows.filter((r,i)=>!scenario.rows[i].fault)).keys(),Number);
    observed.response=JSON.parse(sql(`BEGIN; ${actor} SELECT rpc_import_payments('${workspace}',${q(JSON.stringify(payload))}::jsonb,false); COMMIT;`));observed.committed=true;
    observed.after=state();observed.independentConnectionRead=true;
    try {
      const actualFailed=observed.response.results.flatMap((r,i)=>r.status==='failed'?[i]:[]);assert.deepEqual(actualFailed,scenario.failed);
      assert.equal(observed.response.errors,scenario.failed.length);assert.equal(observed.response.skipped,scenario.failed.length);assert.equal(observed.response.inserted,scenario.rows.length-scenario.failed.length);assert.equal(observed.response.ok,scenario.failed.length===0);
      assert.equal(observed.after.main.paid,scenario.paid);assert.equal(observed.after.main.outstanding,Math.max(0,100-scenario.paid));assert.equal(Math.round(observed.after.main.signed*100),Math.round((100-scenario.paid)*100));assert.equal(observed.after.other.paid,scenario.otherPaid??0);
      const actualPayments=Object.fromEntries(observed.after.payments.filter(p=>p.invoice===main).map(p=>[p.reference.slice(prefix.length),p.amount]));assert.deepEqual(actualPayments,scenario.payments);
      assert.deepEqual(observed.previewAfterKnownFaultFailed,scenario.failed.filter(i=>!scenario.rows[i].fault));
      for(const i of scenario.failed)assert.match(observed.response.results[i].error,scenario.rows[i].fault?/f14_injected_write_failure/:/Payment exceeds invoice outstanding balance/);
      observed.passed=true;
    }catch(error){observed.passed=false;observed.failure=error.message;}
    console.log(`${observed.passed?'PASS':'FAIL'} committed: ${scenario.name}; paid=${observed.after.main.paid}`);
  }
  result.phase='complete';
 }catch(error){result.errors.push({phase:result.phase,message:error.message,stderr:error.stderr?.toString()});}
 finally{
   if(started){try{run('pg_ctl',['-D',data,'-m','fast','-w','stop']);assert.equal(fs.existsSync(path.join(data,'postmaster.pid')),false);result.finalState='stopped; synthetic cluster and evidence retained';}catch(error){result.errors.push({phase:'stop-own-cluster',message:error.message});result.finalState='stop failed';}}
   else result.finalState='not started';
   fs.writeFileSync(path.join(root,'result.json'),JSON.stringify(result,null,2),{flag:'wx'});
   console.log(JSON.stringify({root,database,port,baseline,phase:result.phase,passed:result.cases.filter(x=>x.passed).length,failed:result.cases.filter(x=>!x.passed).length,errors:result.errors,finalState:result.finalState},null,2));
 }
 if(result.errors.length||result.cases.some(x=>!x.passed)||result.cases.length!==scenarios.length)process.exitCode=1;
})();

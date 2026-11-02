const {preserveCapturedBodies}=require('./f14-reviewed-baseline.cjs');
// Only called by the fresh-cluster harness. No application or provider is loaded.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const crypto = require('node:crypto');

module.exports = async ({sql,read,q,result,assert,root,psql,psqlArgs,env}) => {
  const signature='public.rpc_import_payments(uuid,jsonb,boolean)';
  const call="public.rpc_import_payments(NULL,'[]'::jsonb,true)";
  const message='Payment imports are suspended for F14 maintenance';
  const original=result.importerMetadata.definition;
  const migration=read('supabase/migrations/20261028120000_payment_import_rejected_row_capacity.sql');
  const corrected=migration.match(/CREATE OR REPLACE FUNCTION public\.rpc_import_payments\([\s\S]*?\nEND;\r?\n\$\$;/)[0];
  const gate=original.split('AS $function$')[0]+`AS $function$\nBEGIN\n  RAISE EXCEPTION '${message}' USING ERRCODE='55000';\nEND;\n$function$;`;
  const catalog=read('scripts/tests/fixtures/f14-baseline-catalog.sql');
  const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
  const sessions=[];
  const inventory=JSON.parse(sql(`SELECT json_build_object('signatures',(SELECT json_agg(p.oid::regprocedure::text)
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='rpc_import_payments'),
    'potentialWrappers',(SELECT json_agg(p.oid::regprocedure::text) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname<>'rpc_import_payments' AND p.prosrc LIKE '%rpc_import_payments%'));`));
  assert.equal(inventory.signatures.length,1);assert.equal(inventory.potentialWrappers,null);
  result.runtimeInventory={...inventory,staticApplicationEntry:'app/[workspaceId]/settings/import/actions/payments.ts:735',limitation:'Catalog text/dependencies cannot prove absence of dynamically constructed external callers; live caller census remains mandatory.'};
  result.sources.rolloutMigrationSha256=sha(migration);result.sources.gateSha256=sha(gate);
  fs.writeFileSync(path.join(root,'captured-pre-change-definition.sql'),original+';\n',{flag:'wx'});
  fs.writeFileSync(path.join(root,'maintenance-gate.sql'),gate+'\n',{flag:'wx'});
  const metadata=db=>JSON.parse(sql(`SELECT json_build_object('oid',p.oid,'owner',pg_get_userbyid(p.proowner),
    'acl',p.proacl,'security',p.prosecdef,'config',p.proconfig,'signature',pg_get_function_identity_arguments(p.oid))
    FROM pg_proc p WHERE p.oid='${signature}'::regprocedure;`,db));
  const body=db=>sql(`SELECT prosrc FROM pg_proc WHERE oid='${signature}'::regprocedure;`,db);
  const before=metadata(result.database),dependencies=sql(catalog);
  fs.writeFileSync(path.join(root,'captured-pre-change-security.json'),JSON.stringify(before,null,2),{flag:'wx'});
  const clone=label=>{const db=result.database+'_'+label;sql(`CREATE DATABASE ${db} TEMPLATE ${result.database};`,'postgres');return db;};
  const negativeDefinition=clone('definition'),negativeAcl=clone('acl'),failedMigration=clone('migration');
  function session(db,name){
    const args=psqlArgs.slice();args[args.indexOf('-d')+1]=db;
    const process=cp.spawn(psql,args,{env,windowsHide:true,stdio:['pipe','pipe','pipe']});
    const s={process,out:'',err:'',closed:false};sessions.push(s);
    process.stdout.on('data',b=>s.out+=b);process.stderr.on('data',b=>s.err+=b);
    process.on('close',code=>{s.closed=true;s.code=code;});process.on('error',e=>{s.err+=e.message;s.closed=true;s.code=-1;});
    s.send=input=>process.stdin.write(preserveCapturedBodies(input)+'\n');
    s.send(`SET application_name=${q(name)};`);return s;
  }
  const wait=async(predicate,label,limit=15000)=>{
    const start=Date.now();while(!predicate()){
      if(Date.now()-start>limit)throw Error('Timed out: '+label);
      await new Promise(resolve=>setTimeout(resolve,50));
    }
  };
  const marker=async(s,label)=>{await wait(()=>s.out.includes(label)||s.closed,label);assert.ok(s.out.includes(label),s.err);};
  const probe=async(name,fn)=>{
    const entry={name};result.cases.push(entry);
    try{await fn();entry.passed=true;}catch(error){entry.passed=false;entry.failure=error.message;throw error;}
    finally{console.log(`${entry.passed?'PASS':'FAIL'} rollout: ${name}`);}
  };
  const rejected=(db,role,expression=call)=>{
    let error;try{sql(`SET ROLE ${role}; SELECT ${expression};`,db);}catch(e){error=e;}
    assert.ok(error,'Expected maintenance rejection');assert.match(error.stderr.toString(),new RegExp(message));
  };
  const assertBlocked=db=>{
    // Including owner and an owner-executed SQL wrapper: no ACL bypass of this gate.
    for(const role of ['service_role','postgres'])rejected(db,role);
    for(const role of ['anon','authenticated'])assert.throws(()=>sql(`SET ROLE ${role}; SELECT ${call};`,db),/permission denied for function/);
    assert.match(body(db),new RegExp(message));
  };
  const restoreTransaction=pre=>`BEGIN; SET LOCAL ROLE postgres;\n${pre};\n${migration}\n${gate}\nCOMMIT;`;
  let blocker,flight,oldTransaction,prepared,maintenance;
  const preparedGid='f14_rollout_'+crypto.randomUUID();
  let preparedOutstanding=false;
  try {
    // A fixture-only owner wrapper models a bypass that an ACL-only gate misses.
    sql(`CREATE FUNCTION public.f14_fixture_owner_wrapper() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=public
      AS 'SELECT public.rpc_import_payments(NULL,''[]''::jsonb,true)';
      REVOKE ALL ON FUNCTION public.f14_fixture_owner_wrapper() FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.f14_fixture_owner_wrapper() TO service_role;`);
    const org=crypto.randomUUID(),workspace=crypto.randomUUID(),client=crypto.randomUUID(),invoice=crypto.randomUUID();
    sql(`BEGIN; INSERT INTO organizations(id,name) VALUES ('${org}','F14 rollout synthetic');
      INSERT INTO workspaces(id,name,organization_id) VALUES ('${workspace}','F14 rollout synthetic','${org}');
      INSERT INTO workspace_plans(workspace_id,plan,invoice_limit_monthly,client_limit) VALUES ('${workspace}','business',1000,1000);
      INSERT INTO workspace_subscriptions(workspace_id,status,plan,payment_provider,current_period_starts_at,current_period_ends_at)
        VALUES ('${workspace}','active','business','manual',now()-interval '1 day',now()+interval '30 days');
      INSERT INTO settings(workspace_id,timezone,default_currency,auto_send_reminders) VALUES ('${workspace}','UTC','USD',false);
      INSERT INTO clients(id,workspace_id,organization_id,name,currency,email,is_active)
        VALUES ('${client}','${workspace}','${org}','Synthetic client','USD','f14@example.invalid',true);
      INSERT INTO invoices(id,workspace_id,organization_id,client_id,invoice_number,amount,subtotal,currency,issue_date,due_date,status)
        VALUES ('${invoice}','${workspace}','${org}','${client}','F14-ROLLOUT',100,100,'USD','2026-10-01','2026-10-25','sent');
      INSERT INTO invoice_items(organization_id,invoice_id,name,quantity,unit_price) VALUES ('${org}','${invoice}','Synthetic line',1,100); COMMIT;`);
    blocker=session(result.database,'f14-test-barrier');
    blocker.send('BEGIN; LOCK TABLE public.payments IN ACCESS EXCLUSIVE MODE;\n\\echo barrier-ready');await marker(blocker,'barrier-ready');
    flight=session(result.database,'f14-in-flight');
    const payload=[{rowId:'flight',invoice_number:'F14-ROLLOUT',amount:1,currency:'USD',payment_date:'2026-10-28',status:'completed',transaction_id:'F14-IN-FLIGHT'}];
    flight.send(`BEGIN; SET LOCAL ROLE service_role; SELECT public.rpc_import_payments('${workspace}',${q(JSON.stringify(payload))}::jsonb,false);\n\\echo flight-returned`);
    await wait(()=>sql("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND application_name='f14-in-flight' AND wait_event_type='Lock';")==='1','actual importer waiting on fixture barrier');
    oldTransaction=session(result.database,'f14-old-transaction');oldTransaction.send('BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT 1;\n\\echo old-ready');await marker(oldTransaction,'old-ready');
    prepared=session(result.database,'f14-prepared');prepared.send(`BEGIN ISOLATION LEVEL REPEATABLE READ; SET LOCAL ROLE service_role; SELECT 1; PREPARE f14_prepared AS SELECT ${call};\n\\echo prepared-ready`);await marker(prepared,'prepared-ready');
    // Fixture-only 2PC transaction: separate from the SQL PREPARE above.
    sql(`BEGIN; UPDATE settings SET default_currency=default_currency WHERE workspace_id='${workspace}'; PREPARE TRANSACTION ${q(preparedGid)};`);
    preparedOutstanding=true;
    // Suspension commits separately: subsequent failures cannot undo it.
    sql(gate);const cutoff=sql('SELECT clock_timestamp();');result.gateCutoff=cutoff;
    const census=()=>JSON.parse(sql(`SELECT coalesce(json_agg(json_build_object('pid',pid,'backendStart',backend_start,'transactionStart',xact_start,'state',state,'backendType',backend_type)), '[]'::json)
      FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND xact_start<=${q(cutoff)}::timestamptz;`));
    const preparedCount=()=>Number(sql('SELECT count(*) FROM pg_prepared_xacts WHERE database=current_database();'));
    await probe('committed suspension blocks direct RPC, pooled roles, owner wrapper and prepared calls',async()=>{
      assertBlocked(result.database);rejected(result.database,'service_role','public.f14_fixture_owner_wrapper()');
      prepared.send('EXECUTE f14_prepared;');await wait(()=>prepared.closed,'prepared call rejected');assert.match(prepared.err,new RegExp(message));
      assert.deepEqual(metadata(result.database),before);
    });
    await probe('drain waits for original in-flight call, its transaction, and unrelated old snapshots',async()=>{
      assert.ok(census().length>=3);assert.equal(preparedCount(),1);
      // A bounded drain expiry is a STOP, not permission to terminate or migrate.
      const deadline=Date.now()+200;
      while(Date.now()<deadline && (census().length>0 || preparedCount()>0))await new Promise(resolve=>setTimeout(resolve,50));
      result.drainTimeoutObserved=census().length>0 || preparedCount()>0;
      assert.equal(result.drainTimeoutObserved,true);assertBlocked(result.database);
      blocker.send('COMMIT;\n\\echo barrier-released');await marker(blocker,'barrier-released');
      await marker(flight,'flight-returned');assert.match(flight.out,/"status": "ok"/);
      assert.equal(sql("SELECT count(*) FROM payments WHERE transaction_id='F14-IN-FLIGHT';"),'0','Uncommitted in-flight write must remain invisible');
      assert.ok(census().some(x=>x.state==='idle in transaction'),'Returning from RPC is not transaction drain');
      flight.send('COMMIT;\n\\echo flight-committed');await marker(flight,'flight-committed');
      assert.equal(sql("SELECT count(*) FROM payments WHERE transaction_id='F14-IN-FLIGHT';"),'1');
      assert.ok(census().length>0,'Unrelated pre-gate transaction must still prevent migration');
      oldTransaction.send('ROLLBACK;\n\\echo old-drained');await marker(oldTransaction,'old-drained');
      assert.equal(census().length,0);assert.equal(preparedCount(),1,'Prepared transaction without a backend must still block advancement');
      assertBlocked(result.database);
      // Explicit simulated operator decision, never automatic production cleanup.
      sql(`ROLLBACK PREPARED ${q(preparedGid)};`);preparedOutstanding=false;
      assert.equal(preparedCount(),0);result.preparedTransactionDrainVerified=true;
      result.drainPolicy='Allow admitted calls to finish and commit within approved timeout; no automatic termination. Any old, idle, aborted or prepared transaction prevents advancement.';
    });
    await probe('unchanged migration passes privately while other connections stay suspended',async()=>{
      maintenance=session(result.database,'f14-maintenance');
      maintenance.send('BEGIN; SET LOCAL ROLE postgres;\n'+original+';\n\\echo baseline-private');await marker(maintenance,'baseline-private');
      assertBlocked(result.database);rejected(result.database,'service_role','public.f14_fixture_owner_wrapper()');
      maintenance.send(migration+'\n\\echo corrected-private');await marker(maintenance,'corrected-private');
      assertBlocked(result.database);
      maintenance.send(gate+'\nCOMMIT;\n\\echo migration-gated');await marker(maintenance,'migration-gated');
      assertBlocked(result.database);assert.deepEqual(metadata(result.database),before);assert.equal(sql(catalog),dependencies);
    });
    await probe('unexpected captured definition and unexpected ACL still fail with gate retained',async()=>{
      const bad=original.replace('Missing amount','Unexpected captured baseline');
      sql(bad,negativeDefinition);sql(gate,negativeDefinition);
      assert.throws(()=>sql(restoreTransaction(bad),negativeDefinition),/F14 baseline: importer definition mismatch/);assertBlocked(negativeDefinition);
      sql(`GRANT EXECUTE ON FUNCTION ${signature} TO anon;`,negativeAcl);sql(gate,negativeAcl);
      assert.throws(()=>sql(restoreTransaction(original),negativeAcl),/F14 baseline: importer execution privileges/);
      // Even the unexpected grantee hits the rejecting body; privileges were not normalized.
      rejected(negativeAcl,'anon');assert.match(body(negativeAcl),new RegExp(message));
      assert.equal(sql(`SELECT has_function_privilege('anon','${signature}','EXECUTE');`,negativeAcl),'t');
    });
    await probe('migration exception and private acceptance failure roll back to committed suspension',async()=>{
      sql(gate,failedMigration);
      assert.throws(()=>sql(`BEGIN; ${original}; ${migration}
        DO $fail$ BEGIN RAISE EXCEPTION 'F14 injected migration failure'; END $fail$; COMMIT;`,failedMigration),/F14 injected migration failure/);
      assertBlocked(failedMigration);
      assert.throws(()=>sql(`BEGIN; ${corrected}
        DO $fail$ BEGIN RAISE EXCEPTION 'F14 injected acceptance failure'; END $fail$; COMMIT;`),/F14 injected acceptance failure/);
      assertBlocked(result.database);
      // A failed/abandoned app deployment makes no DB change; no automatic reopen exists.
      result.deploymentFailurePolicy='Remain gated; no deployment/finally hook reopens imports';assertBlocked(result.database);
    });
    await probe('private synthetic acceptance commits only the gate; approved reopening restores intended access',async()=>{
      sql(`BEGIN; ${corrected} SET LOCAL ROLE service_role; SELECT ${call}; RESET ROLE; ${gate} COMMIT;`);
      assertBlocked(result.database);
      // Explicit approval boundary represented here only in the disposable rehearsal.
      sql(corrected);assert.deepEqual(metadata(result.database),before);
      const response=JSON.parse(sql(`SET ROLE service_role; SELECT ${call};`));assert.equal(response.ok,true);assert.equal(response.dry_run,true);
      for(const role of ['anon','authenticated'])assert.throws(()=>sql(`SET ROLE ${role}; SELECT ${call};`),/permission denied for function/);
      assert.equal(sql(catalog),dependencies);
    });
    await probe('rollback re-suspends first and never publishes the vulnerable importer',async()=>{
      sql(gate);assertBlocked(result.database);
      maintenance.send('BEGIN;\n'+original+';\n\\echo rollback-private');await marker(maintenance,'rollback-private');
      assertBlocked(result.database);
      maintenance.send(gate+'\nCOMMIT;\n\\echo rollback-gated');await marker(maintenance,'rollback-gated');
      assertBlocked(result.database);assert.deepEqual(metadata(result.database),before);assert.equal(sql(catalog),dependencies);
      result.finalImportState='suspended after rollback; vulnerable implementation exists only in captured evidence';
    });
  } finally {
    if(preparedOutstanding)sql(`ROLLBACK PREPARED ${q(preparedGid)};`);
    for(const s of sessions)if(!s.closed)s.process.stdin.end('ROLLBACK;\n\\q\n');
    await wait(()=>sessions.every(s=>s.closed),'rehearsal sessions closed',15000);
  }
};

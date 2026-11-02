const fs=require('node:fs');
const path=require('node:path');
const cp=require('node:child_process');
const crypto=require('node:crypto');
const {buildF14Runner}=require('../db/build-f14-gated-runner.cjs');

module.exports=async({sql,q,result,assert,root,psql,psqlArgs,env,read})=>{
  const version='20261028120000',name='payment_import_rejected_row_capacity';
  const historicalPath='D:/arrexia/arrexia/tmp/release-approval-package/apply-approved-eight.sql';
  const verifyPath='D:/arrexia/arrexia/tmp/release-approval-package/verify-release.readonly.sql';
  const historical=fs.readFileSync(historicalPath,'utf8').replaceAll('\r\n','\n');
  const verify=fs.readFileSync(verifyPath,'utf8');
  const receipts=[...historical.matchAll(/INSERT INTO supabase_migrations\.schema_migrations\(version,name,statements\) VALUES \('([^']+)','([^']+)',ARRAY\[\$arrexia_release_file\$([\s\S]*?)\$arrexia_release_file\$\]::text\[\]\);/g)];
  assert.equal(receipts.length,8,'Historical convention must be observed, not guessed');
  const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
  result.historicalReferences={applyPath:historicalPath,applyLfSha256:sha(historical),verifyPath,verifySha256:sha(verify),observedRows:receipts.length,convention:'version/name/one full-file statements text[] element; historical scripts read only, never executed'};
  // Supported synthetic contract, NOT a claim about today's production DDL.
  // The exact runner checks this contract before changing function/history.
  sql(`CREATE SCHEMA supabase_migrations; CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY,statements text[],name text);`);
  for(const r of receipts)sql(`INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES (${q(r[1])},${q(r[2])},ARRAY[${q(r[3])}]::text[]);`);
  result.syntheticHistoryContract='version text PRIMARY KEY NOT DEFERRABLE, statements text[], name text; three columns, no RLS or user triggers';
  const capture=result.importerMetadata.definition;
  const built=buildF14Runner(capture);
  const scriptPath=path.join(root,'apply-f14-gated.psql');
  fs.writeFileSync(scriptPath,built.script,{flag:'wx'});
  fs.writeFileSync(scriptPath+'.manifest.json',JSON.stringify(built.manifest,null,2),{flag:'wx'});
  result.runner={scriptPath,...built.manifest};
  let sequence=0;
  const clone=()=>{const db=result.database+'_'+(++sequence);sql(`CREATE DATABASE ${db} TEMPLATE ${result.database};`,'postgres');sql(built.gate,db);return db;};
  const ledger=db=>JSON.parse(sql(`SELECT coalesce(json_agg(json_build_object('version',version,'name',name,'statements',statements) ORDER BY version),'[]') FROM supabase_migrations.schema_migrations;`,db));
  const metadata=db=>JSON.parse(sql(`SELECT json_build_object('oid',oid,'owner',pg_get_userbyid(proowner),'acl',proacl,'security',prosecdef,'config',proconfig,'args',proargnames,'defaults',pg_get_expr(proargdefaults,0)) FROM pg_proc WHERE oid='public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure;`,db));
  const blocked=db=>{
    assert.match(sql(`SELECT prosrc FROM pg_proc WHERE oid='public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure;`,db),/Payment imports are suspended for F14 maintenance/);
    assert.throws(()=>sql(`SET ROLE service_role; SELECT public.rpc_import_payments(NULL,'[]'::jsonb,true);`,db),/Payment imports are suspended for F14 maintenance/);
  };
  const execute=(db,file=scriptPath)=>{
    const args=psqlArgs.slice();args[args.indexOf('-d')+1]=db;
    args[args.indexOf('-v')+1]='ON_ERROR_STOP=off'; // script MUST override this.
    const output=cp.spawnSync(psql,[...args,'-f',file],{env,windowsHide:true,encoding:'utf8',timeout:120000,maxBuffer:1024*1024});
    return {code:output.status,stdout:output.stdout,stderr:output.stderr};
  };
  const test=(title,fn)=>{
    const c={name:title};result.cases.push(c);
    try{fn(c);c.passed=true;}catch(e){c.passed=false;c.failure=e.message;}
    console.log(`${c.passed?'PASS':'FAIL'} exact runner: ${title}`);
  };
  test('successful whole-file bookkeeping records once, preserves October rows/privileges and remains gated',c=>{
    const db=clone(),before=ledger(db),security=metadata(db),run=execute(db);
    assert.equal(run.code,0,run.stderr);assert.match(run.stdout,/F14_MAINTENANCE_COMMITTED_IMPORTS_REMAIN_SUSPENDED/);
    const after=ledger(db),row=after.find(r=>r.version===version);
    assert.equal(after.length,before.length+1);assert.equal(row.name,name);assert.deepEqual(row.statements,[built.migration]);
    assert.deepEqual(after.filter(r=>r.version!==version),before);assert.deepEqual(metadata(db),security);blocked(db);
    c.recordedVersion=row.version;c.statementElements=row.statements.length;c.independentConnectionRead=true;
    const duplicate=execute(db);assert.equal(duplicate.code,3);assert.match(duplicate.stderr,/already recorded or conflicting/);
    assert.deepEqual(ledger(db),after);blocked(db);c.duplicateRejected=true;
  });
  for(const phase of ['before','after'])test(`SQL failure ${phase} bookkeeping rolls back function and history; script overrides stop-on-error=off`,c=>{
    const db=clone(),before=ledger(db),security=metadata(db);
    const condition=phase==='before'
      ? `NOT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}') AND position('RAISE EXCEPTION USING MESSAGE = format' in (SELECT prosrc FROM pg_proc WHERE oid='public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure))>0`
      : `EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}') AND position('Payment imports are suspended' in (SELECT prosrc FROM pg_proc WHERE oid='public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure))>0`;
    // Fixture-only DDL hook: exact production runner bytes are NOT modified.
    sql(`CREATE FUNCTION public.f14_runner_fault() RETURNS event_trigger LANGUAGE plpgsql AS $fault$
      BEGIN IF ${condition} THEN RAISE EXCEPTION 'F14 injected ${phase} bookkeeping'; END IF; END; $fault$;
      CREATE EVENT TRIGGER f14_runner_fault ON ddl_command_end WHEN TAG IN ('CREATE FUNCTION') EXECUTE FUNCTION public.f14_runner_fault();`,db);
    const run=execute(db);assert.equal(run.code,3);assert.match(run.stderr,new RegExp('F14 injected '+phase+' bookkeeping'));
    assert.doesNotMatch(run.stdout,/F14_MAINTENANCE_COMMITTED/);assert.deepEqual(ledger(db),before);
    assert.deepEqual(metadata(db),security);blocked(db);c.psqlExit=run.code;c.independentConnectionRead=true;
  });
  test('conflicting version is rejected without overwriting it',()=>{
    const db=clone();sql(`INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES ('${version}','conflicting_name',ARRAY['different statement']);`,db);
    const before=ledger(db),run=execute(db);assert.equal(run.code,3);assert.match(run.stderr,/already recorded or conflicting/);assert.deepEqual(ledger(db),before);blocked(db);
  });
  test('same name under a different version is rejected',()=>{
    const db=clone();sql(`INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES ('20990101000000','${name}',ARRAY['conflict']);`,db);
    const before=ledger(db),run=execute(db);assert.equal(run.code,3);assert.match(run.stderr,/name already recorded/);assert.deepEqual(ledger(db),before);blocked(db);
  });
  test('unverified ledger column type fails before any replacement',()=>{
    const db=clone();sql('ALTER TABLE supabase_migrations.schema_migrations ALTER COLUMN statements TYPE text USING array_to_string(statements,chr(10));',db);
    const before=ledger(db),security=metadata(db),run=execute(db);assert.equal(run.code,3);assert.match(run.stderr,/unsupported ledger columns\/types/);
    assert.deepEqual(ledger(db),before);assert.deepEqual(metadata(db),security);blocked(db);
  });
  test('unbuilt template fails closed instead of executing a partial package',()=>{
    const db=clone(),before=ledger(db);const run=execute(db,path.resolve('scripts/db/f14-apply-gated.template.psql'));
    assert.equal(run.code,3);assert.deepEqual(ledger(db),before);blocked(db);
  });
  test('unexpected gate default is rejected rather than silently normalized',()=>{
    const db=clone();sql(built.gate.replace('DEFAULT false','DEFAULT true'),db);
    const before=ledger(db),security=metadata(db),run=execute(db);
    assert.equal(run.code,3);assert.match(run.stderr,/gate or security metadata mismatch/);
    assert.deepEqual(ledger(db),before);assert.deepEqual(metadata(db),security);blocked(db);
  });
  test('reviewed dependency drift aborts the exact runner and retains gate/history',()=>{
    const db=clone(),before=ledger(db);
    sql('ALTER VIEW public.invoices_view RESET (security_invoker);',db);
    const run=execute(db);assert.equal(run.code,3);
    assert.match(run.stderr,/dependency mismatch: relation:invoices_view/);
    assert.deepEqual(ledger(db),before);blocked(db);
  });
  test('drained gate through exact bookkeeping, private acceptance, reopen and gated rollback',c=>{
    const db=clone(),security=metadata(db);blocked(db);
    // No admitted calls in this isolated clone. In-flight/old/prepared drain
    // behavior is exercised separately by f14-rollout-probes.cjs.
    assert.equal(sql(`SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()
      AND pid<>pg_backend_pid() AND xact_start IS NOT NULL;`,db),'0');
    assert.equal(sql('SELECT count(*) FROM pg_prepared_xacts WHERE database=current_database();',db),'0');
    const run=execute(db);assert.equal(run.code,0,run.stderr);blocked(db);
    const corrected=built.migration.match(/CREATE OR REPLACE FUNCTION public\.rpc_import_payments\([\s\S]*?\nEND;\n\$\$;/)[0];
    const call="SELECT public.rpc_import_payments(NULL,'[]'::jsonb,true);";
    const accepted=JSON.parse(sql(`BEGIN; ${corrected} SET LOCAL ROLE service_role;
      ${call} RESET ROLE; ${built.gate} COMMIT;`,db));
    assert.equal(accepted.ok,true);blocked(db);
    sql(`BEGIN; ${corrected} COMMIT;`,db);
    assert.equal(JSON.parse(sql(`SET ROLE service_role; ${call}`,db)).ok,true);
    for(const role of ['anon','authenticated'])assert.equal(sql(`SELECT has_function_privilege('${role}',
      'public.rpc_import_payments(uuid,jsonb,boolean)','EXECUTE');`,db),'f');
    assert.deepEqual(metadata(db),security);
    sql(built.gate,db);blocked(db);
    sql(`BEGIN; ${capture}; ${built.gate} COMMIT;`,db);blocked(db);
    assert.deepEqual(metadata(db),security);
    assert.equal(ledger(db).filter(r=>r.version===version).length,1);
    c.finalState='suspended after rollback; one receipt; no vulnerable public interval';
  });
};

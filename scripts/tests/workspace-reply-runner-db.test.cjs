// Runner-only rehearsal. Fresh native PG cluster; no Docker/existing DB contacts.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),net=require('node:net');
const {exe,env}=require('./local-postgres-config.cjs');
fs.mkdirSync('tmp',{recursive:true});const root=fs.mkdtempSync(path.resolve('tmp/reply-runner-')),data=path.join(root,'data');
const psql='C:/Program Files/PostgreSQL/18/bin/psql.exe';let port,started=false;const outcomes=[];
const args=(db='postgres',role='postgres')=>['-X','-q','-h','127.0.0.1','-p',String(port),'-U',role,'-d',db,'-At','-v','ON_ERROR_STOP=1'];
const sql=(s,db='postgres',role='postgres')=>cp.execFileSync(psql,args(db,role),{input:s,env,encoding:'utf8',windowsHide:true,stdio:'pipe',maxBuffer:16*1024*1024}).trim();
const catalog=fs.readFileSync('scripts/db/workspace-reply-catalog.sql','utf8');
const migration=fs.readFileSync('supabase/migrations/20261103090000_workspace_reply_verification.sql','utf8').replaceAll('\r\n','\n');
const prepare=db=>{
 sql('CREATE DATABASE '+db+';');
 sql(`CREATE TABLE public.workspaces(id uuid PRIMARY KEY);CREATE TABLE public.workspace_members(workspace_id uuid NOT NULL,user_id uuid NOT NULL,role text NOT NULL,PRIMARY KEY(workspace_id,user_id));ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;CREATE SCHEMA supabase_migrations;CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY,name text,statements text[]);INSERT INTO supabase_migrations.schema_migrations VALUES('20000101000000','fixture_only',ARRAY['-- unchanged fixture baseline']);`,db);
};
const state=db=>({objects:JSON.parse(sql(catalog,db)),receipts:JSON.parse(sql("SELECT coalesce(json_agg(row_to_json(s) ORDER BY version),'[]') FROM supabase_migrations.schema_migrations s;",db))});
function run(script,db,label,role='postgres',override={}){
 const file=path.join(root,label+'.psql');fs.writeFileSync(file,script,{flag:'wx'});
 const variables={reply_expected_database:db,reply_expected_server_addr:'127.0.0.1',reply_expected_server_port:String(port),...override};
 const result=cp.spawnSync(psql,[...args(db,role).filter(v=>v!=='-q'),...Object.entries(variables).filter(([,v])=>v!==undefined).flatMap(([k,v])=>['--set',k+'='+v]),'--file',file],{env,encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024});
 fs.writeFileSync(file+'.stdout',result.stdout||'');fs.writeFileSync(file+'.stderr',result.stderr||'');return result;
}
before(async()=>{
 port=await new Promise(r=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
 cp.execFileSync(exe('initdb'),['-D',data,'-U','fixture_admin','-A','trust','--no-locale','-E','UTF8'],{env,stdio:'pipe',windowsHide:true});
 cp.execFileSync(exe('pg_ctl'),['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-h 127.0.0.1 -p ${port} -c max_worker_processes=0 -c shared_preload_libraries=`,'-w','start'],{env,stdio:'ignore',windowsHide:true});started=true;
 const identity=JSON.parse(sql("select json_build_object('directory',current_setting('data_directory'),'address',host(inet_server_addr()),'port',inet_server_port());",'postgres','fixture_admin'));assert.equal(fs.realpathSync(identity.directory),fs.realpathSync(data));assert.equal(identity.address,'127.0.0.1');assert.equal(identity.port,port);
 sql('CREATE ROLE postgres LOGIN CREATEDB NOSUPERUSER;CREATE ROLE anon NOLOGIN;CREATE ROLE authenticated NOLOGIN;CREATE ROLE service_role NOLOGIN BYPASSRLS;ALTER DATABASE postgres OWNER TO postgres;','postgres','fixture_admin');
 assert.equal(sql("select rolsuper from pg_roles where rolname='postgres';"),'f');
 if(process.env.ARREXIA_REPLY_CAPTURE_CONTRACT==='1'){
  prepare('reply_capture');sql(migration,'reply_capture');
  const objects=JSON.parse(sql('SET search_path=pg_catalog,public;'+catalog,'reply_capture'));
  const crypto=require('node:crypto');const manifest={migrationSha256:crypto.createHash('sha256').update(migration).digest('hex'),objects};
  fs.writeFileSync('scripts/tests/fixtures/workspace-reply-approved.json',JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
 }
 console.log('Fresh runner-only cluster verified at '+root);
});
after(()=>{if(started)cp.execFileSync(exe('pg_ctl'),['-D',data,'-m','fast','-w','stop'],{env,stdio:'ignore',windowsHide:true});fs.writeFileSync(path.join(root,'result.json'),JSON.stringify({root,port,stopped:started,scope:'runner transactions/security only; application tests reused',outcomes},null,2));});
test('apply, independent committed receipt, read-only preflight and exact no-op repeat',()=>{
 const {build}=require('../db/build-workspace-reply-runner.cjs'),b=build();prepare('reply_success');
 const pre=run(b.preflight,'reply_success','preflight-ready');assert.equal(pre.status,0,pre.stderr);assert.match(pre.stderr,/REPLY_PREFLIGHT_READY/);assert.match(pre.stdout,/\r?\non\r?\nROLLBACK/);
 const applied=run(b.runner,'reply_success','success');assert.equal(applied.status,0,applied.stderr);
 const committed=state('reply_success');assert.equal(Object.keys(committed.objects).length,11);assert.equal(committed.receipts.length,2);assert.equal(committed.receipts[1].statements.length,1);assert.equal(committed.receipts[1].statements[0],migration);
 sql("INSERT INTO public.workspaces VALUES('00000000-0000-0000-0000-000000000001');INSERT INTO public.workspace_reply_addresses(workspace_id,verified_address,verified_at) VALUES('00000000-0000-0000-0000-000000000001','synthetic@example.test',now());INSERT INTO public.workspace_reply_audit(workspace_id,event) VALUES('00000000-0000-0000-0000-000000000001','synthetic_witness');INSERT INTO public.workspace_reply_requests(workspace_id,address,token_hash,requested_by,expires_at) VALUES('00000000-0000-0000-0000-000000000001','pending@example.test',repeat('a',64),'00000000-0000-0000-0000-000000000002',now()+interval '1 hour');",'reply_success');
 const witness='SELECT row_to_json(s) FROM public.workspace_reply_addresses s;SELECT row_to_json(s) FROM public.workspace_reply_audit s;SELECT row_to_json(s) FROM public.workspace_reply_requests s;';
 const dataBefore=sql(witness,'reply_success');
 const repeat=run(b.runner,'reply_success','repeat');assert.equal(repeat.status,0,repeat.stderr);assert.match(repeat.stderr,/ALREADY_APPLIED_NO_CHANGES/);assert.deepEqual(state('reply_success'),committed);assert.equal(sql(witness,'reply_success'),dataBefore);
 const post=run(b.preflight,'reply_success','preflight-applied');assert.equal(post.status,0,post.stderr);assert.match(post.stderr,/REPLY_PREFLIGHT_ALREADY_APPLIED/);outcomes.push('success + receipt + readonly preflight + repeat');
});
test('exact runner rolls back DDL and receipt on before/after-history failures',()=>{
 const {runner}=require('../db/build-workspace-reply-runner.cjs').build();
 for(const phase of ['before','after']){
  const db='reply_fail_'+phase;prepare(db);const before=state(db);
  sql(`CREATE FUNCTION public.runner_fail_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'SYNTHETIC_AFTER_HISTORY'; END $$;
  CREATE FUNCTION public.runner_fault() RETURNS event_trigger LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN IF TG_TAG='GRANT' AND to_regprocedure('public.rpc_workspace_reply(uuid,uuid,text,text,text)') IS NOT NULL THEN ${phase==='before'?"RAISE EXCEPTION 'SYNTHETIC_BEFORE_HISTORY';":"CREATE TRIGGER synthetic_history_failure AFTER INSERT ON supabase_migrations.schema_migrations FOR EACH ROW EXECUTE FUNCTION public.runner_fail_history();"} END IF;END $$;
  CREATE EVENT TRIGGER synthetic_fault ON ddl_command_end EXECUTE FUNCTION public.runner_fault();`,db,'fixture_admin');
  const failed=run(runner,db,'failure-'+phase);assert.notEqual(failed.status,0);assert.match(failed.stderr,new RegExp('SYNTHETIC_'+phase.toUpperCase()+'_HISTORY'));assert.deepEqual(state(db),before);outcomes.push(phase+'-history failure atomically rolled back');
 }
});
test('partial objects, wrong receipt, schema/ACL drift, wrong owner and ledger drift reject unchanged',()=>{
 const {runner,preflight}=require('../db/build-workspace-reply-runner.cjs').build();
 const scenarios=[['partial',"create table public.workspace_reply_addresses(id integer);",false],['receipt',"insert into supabase_migrations.schema_migrations values('20261103090000','wrong_name',ARRAY['wrong']);",false],['receipt_body',"insert into supabase_migrations.schema_migrations values('20261103090000','workspace_reply_verification',ARRAY['wrong']);",false],['name_collision',"insert into supabase_migrations.schema_migrations values('20990101000000','workspace_reply_verification',ARRAY['wrong']);",false],['missing_receipt',"delete from supabase_migrations.schema_migrations where version='20261103090000';",true],['acl',"grant execute on function public.rpc_workspace_reply(uuid,uuid,text,text,text) to anon;",true],['definition',"alter function public.rpc_workspace_reply(uuid,uuid,text,text,text) security invoker;",true],['owner',"alter function public.rpc_workspace_reply(uuid,uuid,text,text,text) owner to fixture_admin;",true],['overload',"create function public.rpc_workspace_reply(text) returns boolean language sql as $$select true$$;",true],['rule',"create rule synthetic_no_audit as on insert to public.workspace_reply_audit do instead nothing;",true],['collation','alter table public.workspace_reply_requests alter column address type text collate "POSIX";',true],['ledger',"alter table supabase_migrations.schema_migrations enable row level security;",false],['ledger_type',"alter table supabase_migrations.schema_migrations alter column statements type jsonb using to_jsonb(statements);",false]];
 for(const [name,mutation,install] of scenarios){const db='reply_bad_'+name;prepare(db);if(install){const r=run(runner,db,'setup-'+name);assert.equal(r.status,0,r.stderr);}sql(mutation,db,name==='owner'?'fixture_admin':'postgres');const before=state(db);for(const [kind,script] of [['preflight',preflight],['runner',runner]]){const r=run(script,db,kind+'-reject-'+name);assert.notEqual(r.status,0);assert.deepEqual(state(db),before);}outcomes.push(name+' rejected without repair');}
 prepare('reply_wrong_installer');const before=state('reply_wrong_installer'),r=run(runner,'reply_wrong_installer','wrong-installer','fixture_admin');assert.notEqual(r.status,0);assert.deepEqual(state('reply_wrong_installer'),before);outcomes.push('wrong installer rejected');
});
test('concurrent exact runners serialize to one receipt and an unchanged repeat',async()=>{
 const {runner}=require('../db/build-workspace-reply-runner.cjs').build(),db='reply_concurrent';prepare(db);
 sql(`CREATE FUNCTION public.runner_delay() RETURNS event_trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_TAG='GRANT' AND to_regprocedure('public.rpc_workspace_reply(uuid,uuid,text,text,text)') IS NOT NULL THEN PERFORM pg_sleep(1);END IF;END$$;CREATE EVENT TRIGGER synthetic_delay ON ddl_command_end EXECUTE FUNCTION public.runner_delay();`,db,'fixture_admin');
 const asyncRun=label=>new Promise(resolve=>{const file=path.join(root,label+'.psql');fs.writeFileSync(file,runner);const child=cp.execFile(psql,[...args(db),'-v','reply_expected_database='+db,'-v','reply_expected_server_addr=127.0.0.1','-v','reply_expected_server_port='+port,'-f',file],{env,encoding:'utf8',windowsHide:true},(error,stdout,stderr)=>{fs.writeFileSync(file+'.stdout',stdout||'');fs.writeFileSync(file+'.stderr',stderr||'');resolve({status:error?.code??0,stderr});});});
 const results=await Promise.all([asyncRun('concurrent-one'),asyncRun('concurrent-two')]);assert.ok(results.every(r=>r.status===0),JSON.stringify(results));assert.equal(results.filter(r=>r.stderr.includes('INSTALLED_AND_RECORDED')).length,1);assert.equal(results.filter(r=>r.stderr.includes('ALREADY_APPLIED_NO_CHANGES')).length,1);assert.equal(state(db).receipts.length,2);outcomes.push('concurrent runners serialize to one exact receipt');
});
test('target mismatch rejects safely',()=>{
 const {runner,preflight}=require('../db/build-workspace-reply-runner.cjs').build();prepare('reply_target');const before=state('reply_target');
 for(const [kind,script] of [['runner',runner],['preflight',preflight]]){const r=run(script,'reply_target','wrong-target-'+kind,'postgres',{reply_expected_server_addr:'127.0.0.2'});assert.notEqual(r.status,0);assert.deepEqual(state('reply_target'),before);}outcomes.push('typed target mismatch rejected');
 const missing=run(preflight,'reply_target','missing-target','postgres',{reply_expected_database:undefined});assert.notEqual(missing.status,0);assert.deepEqual(state('reply_target'),before);outcomes.push('missing target input rejected with nonzero exit');
});
test('unexpected API role capability rejects without grants or repair',()=>{
 const {runner,preflight}=require('../db/build-workspace-reply-runner.cjs').build(),db='reply_role_drift';prepare(db);const before=state(db);
 sql('ALTER ROLE anon BYPASSRLS;',db,'fixture_admin');try{
  for(const [kind,script] of [['runner',runner],['preflight',preflight]]){const r=run(script,db,'role-drift-'+kind);assert.notEqual(r.status,0);assert.deepEqual(state(db),before);}
 }finally{sql('ALTER ROLE anon NOBYPASSRLS;',db,'fixture_admin');}outcomes.push('unexpected role capability rejected without repair');
});

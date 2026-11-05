// Existing native disposable-fixture infrastructure. No Docker/existing DB access.
const {test,before,after}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),net=require('node:net');
const {exe,env}=require('./local-postgres-config.cjs');
const root=fs.mkdtempSync(path.resolve('tmp/customer-reply-runner-')),data=path.join(root,'data');
const psql='C:/Program Files/PostgreSQL/18/bin/psql.exe';let port,started=false;const outcomes=[];
const args=(db='postgres',role='postgres')=>['-X','-q','-h','127.0.0.1','-p',String(port),'-U',role,'-d',db,'-At','-v','ON_ERROR_STOP=1'];
const sql=(s,db='postgres',role='postgres')=>cp.execFileSync(psql,args(db,role),{input:s,env,encoding:'utf8',windowsHide:true,stdio:'pipe',maxBuffer:16*1024*1024}).trim();
const read=p=>fs.readFileSync(p,'utf8').replaceAll('\r\n','\n'),quote=s=>"'"+s.replaceAll("'","''")+"'";
const migration=read('supabase/migrations/20261105090000_workspace_customer_reply_routing.sql');
const phaseOne=read('supabase/migrations/20261103090000_workspace_reply_verification.sql');
function prepare(db){
 sql('CREATE DATABASE '+db+';');
 sql(`CREATE TABLE public.workspaces(id uuid PRIMARY KEY);CREATE TABLE public.workspace_members(workspace_id uuid NOT NULL,user_id uuid NOT NULL,role text NOT NULL,PRIMARY KEY(workspace_id,user_id));ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;CREATE SCHEMA supabase_migrations;CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY,name text,statements text[]);`,db);
 sql(phaseOne,db);sql(`INSERT INTO supabase_migrations.schema_migrations VALUES('20261103090000','workspace_reply_verification',ARRAY[${quote(phaseOne)}]::text[]);`,db);
}
function state(db){return sql(`SELECT coalesce(json_agg(s ORDER BY version),'[]') FROM supabase_migrations.schema_migrations s;SELECT coalesce(json_agg(json_build_object('id',p.oid::regprocedure::text,'definition',pg_get_functiondef(p.oid),'owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text) ORDER BY p.oid::regprocedure::text),'[]') FROM pg_proc p WHERE pronamespace='public'::regnamespace AND proname='rpc_customer_reply_address';`,db);}
function run(script,db,label,override={},role='postgres'){
 const file=path.join(root,label+'.psql');fs.writeFileSync(file,script,{flag:'wx'});
 const vars={cr_expected_database:db,cr_expected_server_addr:'127.0.0.1',cr_expected_server_port:String(port),...override};
 const r=cp.spawnSync(psql,[...args(db,role).filter(v=>v!=='-q'),...Object.entries(vars).filter(([,v])=>v!==undefined).flatMap(([k,v])=>['-v',k+'='+v]),'-f',file],{env,encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024});
 fs.writeFileSync(file+'.stdout',r.stdout||'');fs.writeFileSync(file+'.stderr',r.stderr||'');return r;
}
before(async()=>{
 port=await new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
 cp.execFileSync(exe('initdb'),['-D',data,'-U','fixture_admin','-A','trust','--no-locale','-E','UTF8'],{env,stdio:'pipe',windowsHide:true});
 cp.execFileSync(exe('pg_ctl'),['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-h 127.0.0.1 -p ${port} -c max_worker_processes=0 -c shared_preload_libraries=`,'-w','start'],{env,stdio:'ignore',windowsHide:true});started=true;
 const id=JSON.parse(sql("select json_build_object('directory',current_setting('data_directory'),'address',host(inet_server_addr()),'port',inet_server_port());",'postgres','fixture_admin'));
 a.equal(fs.realpathSync(id.directory),fs.realpathSync(data));a.equal(id.address,'127.0.0.1');a.equal(id.port,port);
 sql('CREATE ROLE postgres LOGIN CREATEDB NOSUPERUSER;CREATE ROLE anon NOLOGIN;CREATE ROLE authenticated NOLOGIN;CREATE ROLE service_role NOLOGIN BYPASSRLS;ALTER DATABASE postgres OWNER TO postgres;','postgres','fixture_admin');
 a.equal(sql("select rolsuper from pg_roles where rolname='postgres';"),'f');
 console.log('Verified disposable native fixture, non-superuser postgres: '+root);
});
after(()=>{if(started)cp.execFileSync(exe('pg_ctl'),['-D',data,'-m','fast','-w','stop'],{env,stdio:'ignore',windowsHide:true});fs.writeFileSync(path.join(root,'result.json'),JSON.stringify({root,port,stopped:started,outcomes},null,2));});
test('complete read-only preflight, install and receipt, independent committed reads, exact repeat',()=>{
 const b=require('../db/build-customer-reply-runner.cjs').build(),db='cr_success';prepare(db);
 const pre=run(b.preflight,db,'preflight-ready');a.equal(pre.status,0,pre.stderr);a.match(pre.stderr,/PREFLIGHT_READY/);a.match(pre.stdout,/\r?\non\r?\nROLLBACK/);
 const install=run(b.runner,db,'install');a.equal(install.status,0,install.stderr);a.match(install.stdout,/CUSTOMER_REPLY_RUNNER_COMMITTED/);
 const receipt=JSON.parse(sql("select row_to_json(s) from supabase_migrations.schema_migrations s where version='20261105090000';",db));a.equal(receipt.name,'workspace_customer_reply_routing');a.deepEqual(receipt.statements,[migration]);
 sql("insert into public.workspaces values('00000000-0000-0000-0000-000000000001');insert into public.workspace_reply_addresses(workspace_id,verified_address,verified_at) values('00000000-0000-0000-0000-000000000001','synthetic@example.test',now());",db);
 a.match(sql("begin read only;set local role service_role;select public.rpc_customer_reply_address('00000000-0000-0000-0000-000000000001');rollback;",db,'fixture_admin'),/synthetic@example.test/);
 const before=state(db),repeat=run(b.runner,db,'repeat');a.equal(repeat.status,0,repeat.stderr);a.match(repeat.stderr,/ALREADY_APPLIED_NO_CHANGES/);a.equal(state(db),before);
 const post=run(b.preflight,db,'preflight-applied');a.equal(post.status,0,post.stderr);a.match(post.stderr,/PREFLIGHT_ALREADY_APPLIED/);outcomes.push('readonly preflight, install, exact complete receipt, committed service-role read, no-op repeat');
});
test('exact runner fails atomically before and after bookkeeping',()=>{
 const {runner}=require('../db/build-customer-reply-runner.cjs').build();
 for(const phase of ['before','after']){const db='cr_fail_'+phase;prepare(db);const before=state(db);
 sql(`CREATE FUNCTION public.synthetic_history_failure() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'SYNTHETIC_AFTER_HISTORY';END$$;
 CREATE FUNCTION public.synthetic_ddl_failure() RETURNS event_trigger LANGUAGE plpgsql SECURITY DEFINER AS $$BEGIN IF TG_TAG='GRANT' AND to_regprocedure('public.rpc_customer_reply_address(uuid)') IS NOT NULL THEN ${phase==='before'?"RAISE EXCEPTION 'SYNTHETIC_BEFORE_HISTORY';":"CREATE TRIGGER synthetic_ledger_failure AFTER INSERT ON supabase_migrations.schema_migrations FOR EACH ROW EXECUTE FUNCTION public.synthetic_history_failure();"} END IF;END$$;
 CREATE EVENT TRIGGER synthetic_fault ON ddl_command_end EXECUTE FUNCTION public.synthetic_ddl_failure();`,db,'fixture_admin');
 const result=run(runner,db,'fail-'+phase);a.notEqual(result.status,0);a.match(result.stderr,new RegExp('SYNTHETIC_'+phase.toUpperCase()+'_HISTORY'));a.equal(state(db),before);outcomes.push(phase+' bookkeeping failure rolled back function + receipt');}
});
test('conflicting/incomplete states, ACL, owner, definition, dependencies and ledger fail unchanged',()=>{
 const {runner,preflight}=require('../db/build-customer-reply-runner.cjs').build();
 const cases=[['partial',"create function public.rpc_customer_reply_address(uuid) returns text language sql as $$select 'wrong'::text$$;",false],['receipt',"insert into supabase_migrations.schema_migrations values('20261105090000','wrong',ARRAY['wrong']);",false],['name',"insert into supabase_migrations.schema_migrations values('20990101000000','workspace_customer_reply_routing',ARRAY['wrong']);",false],['body',"update supabase_migrations.schema_migrations set statements=ARRAY['wrong'] where version='20261105090000';",true],['missing_receipt',"delete from supabase_migrations.schema_migrations where version='20261105090000';",true],['acl',"grant execute on function public.rpc_customer_reply_address(uuid) to anon;",true],['owner',"alter function public.rpc_customer_reply_address(uuid) owner to fixture_admin;",true],['definition',"alter function public.rpc_customer_reply_address(uuid) security invoker;",true],['overload',"create function public.rpc_customer_reply_address(text) returns jsonb language sql as $$select '{}'::jsonb$$;",true],['dependency',"alter table public.workspace_reply_addresses disable row level security;",false],['ledger',"alter table supabase_migrations.schema_migrations enable row level security;",false]];
 for(const [label,mutation,install]of cases){const db='cr_bad_'+label;prepare(db);if(install){const r=run(runner,db,'setup-'+label);a.equal(r.status,0,r.stderr);}sql(mutation,db,label==='owner'?'fixture_admin':'postgres');const before=state(db);for(const [kind,script]of [['preflight',preflight],['runner',runner]]){const r=run(script,db,kind+'-'+label);a.notEqual(r.status,0,label);a.equal(state(db),before);}outcomes.push(label+' rejected unchanged');}
});
test('identity, missing inputs and installer mismatch stop with nonzero exit',()=>{
 const {runner,preflight}=require('../db/build-customer-reply-runner.cjs').build(),db='cr_identity';prepare(db);const before=state(db);
 for(const [kind,script]of [['preflight',preflight],['runner',runner]])for(const [label,override,role]of [['address',{cr_expected_server_addr:'127.0.0.2'},'postgres'],['missing',{cr_expected_database:undefined},'postgres'],['owner',{},'fixture_admin']]){const r=run(script,db,'identity-'+kind+'-'+label,override,role);a.notEqual(r.status,0);a.equal(state(db),before);}outcomes.push('target, missing variables and installer rejected');
});
test('concurrent runners serialize to exactly one receipt',async()=>{
 const {runner}=require('../db/build-customer-reply-runner.cjs').build(),db='cr_concurrent';prepare(db);
 sql("create function public.synthetic_delay() returns event_trigger language plpgsql as $$begin if TG_TAG='GRANT' and to_regprocedure('public.rpc_customer_reply_address(uuid)') is not null then perform pg_sleep(1);end if;end$$;create event trigger synthetic_delay on ddl_command_end execute function public.synthetic_delay();",db,'fixture_admin');
 const launch=label=>new Promise(resolve=>{const file=path.join(root,label+'.psql');fs.writeFileSync(file,runner,{flag:'wx'});cp.execFile(psql,[...args(db),'-v','cr_expected_database='+db,'-v','cr_expected_server_addr=127.0.0.1','-v','cr_expected_server_port='+port,'-f',file],{env,encoding:'utf8',windowsHide:true},(error,stdout,stderr)=>{fs.writeFileSync(file+'.stdout',stdout||'');fs.writeFileSync(file+'.stderr',stderr||'');resolve({status:error?.code??0,stderr});});});
 const results=await Promise.all([launch('parallel-one'),launch('parallel-two')]);a.ok(results.every(r=>r.status===0),JSON.stringify(results));a.equal(results.filter(r=>r.stderr.includes('INSTALLED_AND_RECORDED')).length,1);a.equal(results.filter(r=>r.stderr.includes('ALREADY_APPLIED_NO_CHANGES')).length,1);a.equal(sql("select count(*) from supabase_migrations.schema_migrations where version='20261105090000';",db),'1');outcomes.push('concurrent runners serialized');
});

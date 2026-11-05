// Disposable synthetic database only. No application credentials or network services.
const {test,before,after}=require('node:test');
const a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {execFileSync,execFile}=require('node:child_process');
const {exe,env}=require('./local-postgres-config.cjs');
const root=fs.mkdtempSync('D:/arrexia/reply-verification-test-'),data=path.join(root,'data');
const port=String(56000+Math.floor(Math.random()*2000));
const args=['-X','-h','127.0.0.1','-p',port,'-U','postgres','-d','postgres','-At','-v','ON_ERROR_STOP=1'];
const sql=s=>execFileSync(exe('psql'),args,{input:require('./f14-reviewed-baseline.cjs').preserveCapturedBodies(s),encoding:'utf8',env,stdio:'pipe',windowsHide:true,maxBuffer:16*1024*1024}).trim();
const asyncSql=s=>new Promise((resolve,reject)=>{const c=execFile(exe('psql'),args,{env,windowsHide:true},(e,o)=>e?reject(e):resolve(o));c.stdin.end(s);});
const w='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002';
const owner='00000000-0000-0000-0000-000000000011',admin='00000000-0000-0000-0000-000000000012',member='00000000-0000-0000-0000-000000000013';
const hash=n=>String(n).padStart(64,'a');
const call=(op,h=hash(1),actor=owner,workspace=w,email='verified@example.test')=>`select public.rpc_workspace_reply('${workspace}','${actor}','${op}','${email}','${h}');`;
const run=(...v)=>JSON.parse(sql('set role service_role;'+call(...v)).split('\n').at(-1));
const reset=()=>sql('truncate public.workspace_reply_audit,public.workspace_reply_requests,public.workspace_reply_addresses;');
let started=false;
before(()=>{
 execFileSync(exe('initdb'),['-D',data,'-U','postgres','-A','trust','--no-locale','-E','UTF8'],{env,stdio:'pipe',windowsHide:true});
 execFileSync(exe('pg_ctl'),['-D',data,'-l',path.join(root,'server.log'),'-o',`-p ${port} -h 127.0.0.1 -c max_worker_processes=0`,'-w','start'],{env,stdio:'ignore',windowsHide:true});started=true;
 const identity=JSON.parse(sql("select json_build_object('directory',current_setting('data_directory'),'address',host(inet_server_addr()),'port',inet_server_port());"));
 a.equal(fs.realpathSync(identity.directory),fs.realpathSync(data));a.equal(identity.address,'127.0.0.1');a.equal(identity.port,Number(port));
 const schemaPath=process.env.ARREXIA_REPLY_SCHEMA_INPUT;
 if(schemaPath){
  const evidence=require('./workspace-reply-full-schema.cjs')({sql,data,port:Number(port),schemaPath});fs.writeFileSync(path.join(root,'schema-fidelity.json'),JSON.stringify(evidence,null,2));
  const org='00000000-0000-0000-0000-000000000021';
  sql(`insert into public.organizations(id,name) values('${org}','Synthetic reply workspace');insert into auth.users(id) values('${owner}'),('${admin}'),('${member}');insert into public.workspaces(id,name,organization_id) values('${w}','Synthetic one','${org}'),('${other}','Synthetic two','${org}');insert into public.workspace_members(workspace_id,user_id,role) values('${w}','${owner}','owner'),('${w}','${admin}','admin'),('${w}','${member}','member');`);
 }else{
  sql(`create role anon;create role authenticated;create role service_role nologin;create table public.workspaces(id uuid primary key);create table public.workspace_members(workspace_id uuid,user_id uuid,role text);insert into public.workspaces values('${w}'),('${other}');insert into public.workspace_members values('${w}','${owner}','owner'),('${w}','${admin}','admin'),('${w}','${member}','member');`);
  sql(fs.readFileSync('supabase/migrations/20261103090000_workspace_reply_verification.sql','utf8'));
 }
 const verificationBefore=sql("select md5(pg_get_functiondef('public.rpc_workspace_reply(uuid,uuid,text,text,text)'::regprocedure));");
 const financialBefore=schemaPath?sql(fs.readFileSync('scripts/tests/fixtures/f14-baseline-catalog.sql','utf8')):null;
 sql(fs.readFileSync('supabase/migrations/20261105090000_workspace_customer_reply_routing.sql','utf8'));
 a.equal(sql("select md5(pg_get_functiondef('public.rpc_workspace_reply(uuid,uuid,text,text,text)'::regprocedure));"),verificationBefore);
 if(schemaPath)a.equal(sql(fs.readFileSync('scripts/tests/fixtures/f14-baseline-catalog.sql','utf8')),financialBefore);
 console.log('Verified fresh loopback fixture; role service_role; evidence '+root);
});
after(()=>{if(started)execFileSync(exe('pg_ctl'),['-D',data,'-m','fast','-w','stop'],{env,stdio:'ignore',windowsHide:true});});
test('delivery read interface exposes only active workspace routing without broadening access',()=>{
 reset();
 const route=workspace=>JSON.parse(sql(`set role service_role;select coalesce(public.rpc_customer_reply_address('${workspace}'),'null'::jsonb);`).split('\n').at(-1));
 a.deepEqual(route(w),{workspace_id:w,address:null});
 run('request');a.equal(route(w).address,null);run('confirm');
 sql(`insert into public.workspace_reply_addresses(workspace_id,verified_address,verified_at) values('${other}','other@example.test',now());`);
 a.equal(route(w).address,'verified@example.test');a.equal(route(other).address,'other@example.test');
 a.match(sql(`begin read only;set local role service_role;select public.rpc_customer_reply_address('${w}');rollback;`),/verified@example.test/);
 sql("update public.workspace_reply_requests set created_at=now()-interval '2 minutes';");
 run('request',hash(2),owner,w,'pending@example.test');a.equal(route(w).address,'verified@example.test');
 run('cancel');a.equal(route(w).address,'verified@example.test');
 a.equal(route('00000000-0000-0000-0000-000000000099'),null);
 for(const role of ['anon','authenticated'])a.throws(()=>sql(`set role ${role};select public.rpc_customer_reply_address('${w}');`));
 a.throws(()=>sql('set role service_role;select verified_address from public.workspace_reply_addresses;'));
 const meta=JSON.parse(sql("select json_build_object('owner',pg_get_userbyid(proowner),'definer',prosecdef,'volatility',provolatile,'settings',proconfig) from pg_proc where oid='public.rpc_customer_reply_address(uuid)'::regprocedure;"));
 a.equal(meta.owner,'postgres');a.equal(meta.definer,true);a.equal(meta.volatility,'s');a.deepEqual(meta.settings,['search_path=pg_catalog, public']);
 a.equal(sql("select has_function_privilege('anon','public.rpc_customer_reply_address(uuid)','execute') or has_function_privilege('authenticated','public.rpc_customer_reply_address(uuid)','execute');"),'f');
});
test('authorization and private storage deny member, other workspace and direct API access',()=>{
 reset();for(const actor of [member,'00000000-0000-0000-0000-000000000099'])for(const op of ['status','request','resend','cancel','delivery_sent'])a.throws(()=>run(op,hash(1),actor));
 a.throws(()=>run('request',hash(1),owner,other));
 for(const role of ['anon','authenticated']){a.throws(()=>sql(`set role ${role};${call('request')}`));a.throws(()=>sql(`set role ${role};select * from public.workspace_reply_requests;`));}
 a.throws(()=>sql('set role service_role;update public.workspace_reply_addresses set verified_address=\'forged@example.test\';'));
 a.throws(()=>sql('set role service_role;select token_hash from public.workspace_reply_requests;'));
 a.equal(run('request',hash(1),admin).pending.address,'verified@example.test');
 sql(`update public.workspace_members set role='member' where user_id='${admin}';`);
 a.equal(JSON.parse(sql('set role service_role;'+call('confirm').replace(`'${owner}'`,'null')).split('\n').at(-1)).confirmed,true);
 sql(`update public.workspace_members set role='admin' where user_id='${admin}';`);
});
test('single use, exact binding, supersession, expiry, cancellation and old address retention',()=>{
 reset();run('request');a.throws(()=>run('confirm',hash(1),owner,other));run('confirm');a.throws(()=>run('confirm'));
 sql("update public.workspace_reply_requests set created_at=now()-interval '2 minutes';");run('request',hash(2),owner,w,'replacement@example.test');a.equal(run('status').active,'verified@example.test');
 a.throws(()=>run('confirm',hash(1)));sql("update public.workspace_reply_requests set created_at=now()-interval '2 minutes';");
 run('resend',hash(3));a.throws(()=>run('confirm',hash(2)));sql("update public.workspace_reply_requests set created_at=now()-interval '2 minutes',expires_at=now()-interval '1 second' where token_hash='"+hash(3)+"';");a.throws(()=>run('confirm',hash(3)));
 run('cancel');a.equal(run('status').active,'verified@example.test');a.equal(run('status').pending,null);
});
test('durable cooldown, hourly workspace and requester limits',()=>{
 reset();run('request');a.throws(()=>run('resend',hash(2)));a.throws(()=>run('request',hash(2)));
 for(let n=2;n<=5;n++){sql("update public.workspace_reply_requests set created_at=now()-interval '2 minutes';");run('resend',hash(n));}
 sql("update public.workspace_reply_requests set created_at=now()-interval '2 minutes';");a.throws(()=>run('resend',hash(6)));
 reset();for(let n=0;n<10;n++)sql(`insert into public.workspace_reply_requests(workspace_id,address,token_hash,requested_by,created_at,expires_at,state) values('${other}','x@example.test','${hash(n+20)}','${owner}',now()-interval '2 minutes',now()+interval '1 hour','cancelled');`);
 a.throws(()=>run('request'));
});
test('delivery failure retains old destination and pending status; activation audit is atomic',()=>{
 reset();run('request');run('confirm');sql("update public.workspace_reply_requests set created_at=now()-interval '2 minutes';");run('request',hash(2),owner,w,'new@example.test');
 run('delivery_failed',hash(2));a.equal(run('status').pending.delivery,'failed');a.equal(run('status').active,'verified@example.test');
 sql("create function public.reject_reply_audit() returns trigger language plpgsql as $$begin if new.event='activated' then raise exception 'synthetic audit failure';end if;return new;end$$;create trigger synthetic_audit_failure before insert on public.workspace_reply_audit for each row execute function public.reject_reply_audit();");
 a.throws(()=>run('confirm',hash(2)));a.equal(run('status').active,'verified@example.test');
 sql('drop trigger synthetic_audit_failure on public.workspace_reply_audit;');run('confirm',hash(2));a.equal(run('status').active,'new@example.test');
 a.equal(sql("select count(*) from public.workspace_reply_audit where event='activated';"),'2');
});
test('concurrent requests and confirmations serialize, one activation only',async()=>{
 reset();const r=await Promise.allSettled([asyncSql('set role service_role;'+call('request',hash(30))),asyncSql('set role service_role;'+call('request',hash(31)))]);a.equal(r.filter(x=>x.status==='fulfilled').length,1);
 const h=sql("select token_hash from public.workspace_reply_requests where state='pending';");
 const c=await Promise.allSettled([asyncSql('set role service_role;'+call('confirm',h)),asyncSql('set role service_role;'+call('confirm',h))]);a.equal(c.filter(x=>x.status==='fulfilled').length,1);
 a.equal(sql("select count(*) from public.workspace_reply_audit where event='activated';"),'1');
});
test('replacement waiting on confirmation cannot revive a stale token; committed state read independently',async()=>{
 reset();run('request',hash(40));sql("update public.workspace_reply_requests set created_at=now()-interval '2 minutes';");
 // Hold the same lifecycle lock as the RPC. The later replacement is forced to wait.
 const lock=asyncSql(`begin;select pg_advisory_xact_lock(hashtextextended('reply-workspace:${w}',0));${call('confirm',hash(40))}select pg_sleep(2) /* reply-race-holder */;commit;`);
 let ready=false;
 for(let n=0;n<20;n++){
  if(sql("select exists(select 1 from pg_stat_activity where pid<>pg_backend_pid() and query like '%reply-race-holder%' and wait_event='PgSleep');")==='t'){ready=true;break;}
  await new Promise(resolve=>setTimeout(resolve,25));
 }
 a.equal(ready,true,'independent monitor observes the fixture transaction holding its lifecycle lock');
 const replace=asyncSql('set role service_role;'+call('request',hash(41),owner,w,'next@example.test'));
 await Promise.all([lock,replace]);
 a.equal(run('status').active,'verified@example.test');a.equal(run('status').pending.address,'next@example.test');a.throws(()=>run('confirm',hash(40)));
 run('confirm',hash(41));a.equal(run('status').active,'next@example.test');
});

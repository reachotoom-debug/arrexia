// Genuine local Supabase services + actual Next app. No existing resources reused.
// Uses cached images only; every published port binds 127.0.0.1. Never loads .env.
// ARREXIA_TEST_PG_BIN is not needed: SQL runs only inside this test's DB container.
// node scripts/tests/workspace-reply-supabase-integration.cjs <schema-only.sql> <chrome.exe>
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto'),http=require('node:http'),assert=require('node:assert/strict');
const root=fs.mkdtempSync('D:/arrexia/reply-supabase-integration-'),identity=path.basename(root).toLowerCase(),created=[],secrets=[],outbox=[];
const env={};for(const k of ['SystemRoot','WINDIR','SystemDrive','COMSPEC','PATH','Path','PATHEXT','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA'])if(process.env[k]!==undefined)env[k]=process.env[k];
const clean=s=>{for(const secret of secrets)if(secret)s=s.replaceAll(secret,'[fixture-secret-redacted]');return s;};
const result={root,identity,created,checks:[],phases:[],screenshots:[],integrationComplete:false};
const checkpoint=phase=>{result.phases.push(phase);fs.writeFileSync(path.join(root,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({phase,root}));};
const docker=(args,input)=>cp.execFileSync('docker',['--context','desktop-linux',...args],{input,env,encoding:'utf8',windowsHide:true,stdio:'pipe',timeout:120000,maxBuffer:24*1024*1024}).trim();
const q=s=>"'"+String(s).replaceAll("'","''")+"'";
const label='arrexia.reply-integration='+identity;
const names=Object.fromEntries(['db','auth','rest','gateway','mail'].map(x=>[x,identity+'-'+x]));
const images={db:'public.ecr.aws/supabase/postgres:17.11.0.004',auth:'public.ecr.aws/supabase/gotrue:v2.197.0',rest:'public.ecr.aws/supabase/postgrest:v16.4',gateway:'public.ecr.aws/supabase/kong:2.8.1',mail:'public.ecr.aws/supabase/mailpit:v1.31.3'};
let network,ingress,volume,app,mailServer,browser,socket,origin,apiOrigin,mailOrigin,appLog='';
const w=crypto.randomUUID(),w2=crypto.randomUUID();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,limit=120){for(let i=0;i<limit;i++){try{if(await fn())return;}catch{}await sleep(500);}throw Error('Timed out: '+label);}
const freePort=()=>new Promise(r=>{const s=http.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
// Emulate the reviewed Windows psql transport for ordinary source-file CRLF.
// Captured $function$ bodies are encoded first, preserving their exact bytes.
const transport=s=>require('./f14-reviewed-baseline.cjs').preserveCapturedBodies(s).replaceAll('\r\n','\n');
const sql=s=>docker(['exec','-i','-u','postgres',names.db,'psql','-X','-q','-U','postgres','-d','postgres','-At','-v','ON_ERROR_STOP=1'],transport(s));
const adminSql=s=>docker(['exec','-i','-u','postgres',names.db,'psql','-X','-q','-U','supabase_admin','-d','postgres','-At','-v','ON_ERROR_STOP=1'],transport(s));
const check=(label,ok)=>{assert.ok(ok,label);result.checks.push(label);};
const existing=()=>docker(['ps','-a','--format','{{.Names}}']).split('\n').filter(n=>/^supabase_.*_arrexia-local-test$/.test(n)||n==='supabase_db_flowcollect').map(n=>docker(['inspect','--format','{{.Id}}|{{.Name}}|{{.State.Running}}|{{.State.StartedAt}}|{{.RestartCount}}',n])).sort();
function create(type,options=[]){const id=docker(['create','--pull=never','--name',names[type],'--label',label,'--network',type==='gateway'?ingress:network,...options,images[type],...(type==='db'?['postgres','-D','/var/lib/postgresql/data','-c','listen_addresses=*','-c','shared_preload_libraries=','-c','max_worker_processes=0','-c','max_logical_replication_workers=0']:[])]);created.push({type,name:names[type],id});if(type==='gateway')docker(['network','connect',network,names[type]]);checkpoint('created-'+type);return id;}
function envFile(name,values){const file=path.join(root,name+'.env');fs.writeFileSync(file,Object.entries(values).map(([k,v])=>k+'='+v).join('\n'));return file;}
function jwt(role,secret){const value=Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')+'.'+Buffer.from(JSON.stringify({iss:'supabase-local',role,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+86400})).toString('base64url');const token=value+'.'+crypto.createHmac('sha256',secret).update(value).digest('base64url');secrets.push(token);return token;}
let anon,service;
async function api(endpoint,{token=service,method='GET',body}={}){const r=await fetch(apiOrigin+endpoint,{method,headers:{apikey:anon,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const text=await r.text();let data;try{data=JSON.parse(text);}catch{data={};}return {status:r.status,data};}
const replyState=async()=>{const r=await api('/rest/v1/rpc/rpc_workspace_reply',{method:'POST',body:{p_workspace:w,p_actor:users.owner,p_operation:'status'}});assert.equal(r.status,200,'service status RPC');return r.data;};
const users={},password=crypto.randomBytes(24).toString('hex');secrets.push(password);
let nextId=0;const pending=new Map();
const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++nextId;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
async function evaluate(expression){const r=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error('Browser evaluation failed');return r.result.value;}
async function navigate(url){await cdp('Page.navigate',{url});await until(()=>evaluate('document.readyState === "complete"'),'page load');}
const text=()=>evaluate('document.body.innerText');
const settingsUrl=()=>origin+'/'+w+'/settings?tab=email';
async function login(role){await cdp('Network.clearBrowserCookies');await navigate(origin+'/login');await until(()=>evaluate('typeof fetch === "function"'),'login page');const status=await evaluate(`fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:${JSON.stringify(role+'@example.test')},password:${JSON.stringify(password)}})}).then(r=>r.status)`);assert.equal(status,200,'real Next login endpoint');await navigate(settingsUrl());await until(()=>text().then(t=>t.includes('Customer reply address')),'actual Settings route',240);}
async function request(address){const count=outbox.length;await evaluate(`document.querySelector('input[name=replyAddress]').value=${JSON.stringify(address)};document.querySelector('input[name=replyAddress]').form.requestSubmit()`);await until(()=>Promise.resolve(outbox.length>count),'actual server-action mail',120);await until(()=>text().then(t=>t.includes('Pending verification: '+address)),'revalidated Settings');}
const age=()=>sql("update public.workspace_reply_requests set created_at=clock_timestamp()-interval '2 minutes';");
const latest=()=>outbox.at(-1).text.match(/http:\/\/127\.0\.0\.1:[0-9]+\/reply-verification#[^\s]+/)[0];
async function screenshots(name){for(const width of [320,390,1280])for(const dark of [false,true]){
 await cdp('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width<500});await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:dark?'dark':'light'}]});
 const sizes=await evaluate('({viewport:innerWidth,document:document.documentElement.scrollWidth})');check('actual '+name+' viewport '+width+' '+(dark?'dark':'light')+' has no page overflow',sizes.document<=sizes.viewport);
 if(name==='actual-settings'){
  const colors=await evaluate(`(()=>{const el=document.querySelector('[aria-labelledby="customer-replies-heading"]');const c=getComputedStyle(el);let parent=el,bg=c.backgroundColor;while(bg==='rgba(0, 0, 0, 0)'&&parent.parentElement){parent=parent.parentElement;bg=getComputedStyle(parent).backgroundColor;}return {text:c.color,background:bg};})()`);
  const luminance=rgb=>rgb.match(/[0-9.]+/g).slice(0,3).map(v=>Number(v)/255).map(v=>v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
  const a=luminance(colors.text),b=luminance(colors.background);check('actual Settings normal-text contrast >=4.5 '+width+' '+(dark?'dark':'light'),(Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5);
 }
 const shot=await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false}),file=path.join(root,name+'-'+width+'-'+(dark?'dark':'light')+'.png');fs.writeFileSync(file,Buffer.from(shot.data,'base64'));result.screenshots.push(file);
}}
async function confirm(url,ok){const before=await replyState();await cdp('Network.clearBrowserCookies');await navigate(url);await until(()=>evaluate('!!document.querySelector("#confirm") && !document.querySelector("#confirm").disabled'),'public confirmation page');check('GET leaves verified destination unchanged',(await replyState()).active===before.active);
 if(ok){
  const proof=Object.fromEntries(new URLSearchParams(new URL(url).hash.slice(1)));
  for(const body of [{...proof,address:'forged@example.test'},{...proof,workspace:w2}]){const r=await fetch(origin+'/api/reply-verification',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});check('valid proof cannot edit address or target another workspace',r.status===400);}
  check('rejected tampering retains original destination',(await replyState()).active===before.active);await screenshots('actual-confirmation');
 }
 await evaluate('document.querySelector("#confirm").click();document.querySelector("#confirm").click()');await until(()=>evaluate('document.querySelector("#message").textContent.length>0'),'confirmation response');check(ok?'public token-only confirmation succeeds':'expired/superseded/reused proof fails',(await text()).includes(ok?'Address verified':'invalid, expired'));}
(async()=>{let before;try{
 assert.ok(process.argv[2]&&process.argv[3],'Provide schema-only evidence and installed Chrome');
 for(const f of ['.env','.env.local','.env.development','.env.development.local'])assert.equal(fs.existsSync(f),false,'No application credential files permitted');
 before=existing();result.existingBefore=before;
 for(const image of Object.values(images))docker(['image','inspect','--format','{{.Id}}',image]);
 const ports={api:await freePort(),app:await freePort(),mail:await freePort()};assert.equal(new Set(Object.values(ports)).size,3);result.ports=ports;result.databasePortPublished=false;
 origin='http://127.0.0.1:'+ports.app;apiOrigin='http://127.0.0.1:'+ports.api;mailOrigin='http://127.0.0.1:'+ports.mail;
 // New directory only: keep generated local fixture credentials private.
 const principal=cp.execFileSync('whoami',[],{encoding:'utf8',windowsHide:true}).trim();cp.execFileSync('icacls',[root,'/inheritance:r','/grant:r',principal+':(OI)(CI)F','SYSTEM:(OI)(CI)F'],{stdio:'ignore',windowsHide:true});
 network=identity+'-network';ingress=identity+'-ingress';volume=identity+'-data';docker(['network','create','--internal','--label',label,network]);docker(['network','create','--label',label,'--opt','com.docker.network.bridge.enable_ip_masquerade=false',ingress]);docker(['volume','create','--label',label,volume]);result.network=network;result.ingress=ingress;result.volume=volume;
 const dbPassword=crypto.randomBytes(24).toString('hex'),jwtSecret=crypto.randomBytes(32).toString('hex');secrets.push(dbPassword,jwtSecret);anon=jwt('anon',jwtSecret);service=jwt('service_role',jwtSecret);
 const pgEnv=envFile('db-private',{POSTGRES_PASSWORD:dbPassword,POSTGRES_DB:'postgres',PGDATA:'/var/lib/postgresql/data'});
 create('db',['--env-file',pgEnv,'--mount','type=volume,source='+volume+',target=/var/lib/postgresql/data']);docker(['start',names.db]);
 await until(()=>{try{return docker(['exec','-u','postgres',names.db,'pg_isready','-h','127.0.0.1','-U','postgres']).includes('accepting');}catch{return false;}},'fresh PostgreSQL final TCP server ready');
 const id=JSON.parse(sql("select json_build_object('db',current_database(),'address',inet_server_addr(),'directory',current_setting('data_directory'),'jobs',current_setting('max_worker_processes'));"));check('new database jobs disabled',id.jobs==='0');result.databaseIdentity=id;
 const dbMount=JSON.parse(docker(['inspect','--format','{{json .Mounts}}',names.db]));check('new named data volume only',dbMount.some(m=>m.Name===volume));
 // Real platform roles; retain any image-initialized roles, never reuse another DB.
 adminSql(`DO $$BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF; IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN;END IF;IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS;END IF;IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='authenticator') THEN CREATE ROLE authenticator LOGIN NOINHERIT;END IF;IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='supabase_auth_admin') THEN CREATE ROLE supabase_auth_admin LOGIN;END IF;END$$;ALTER ROLE authenticator PASSWORD ${q(dbPassword)};ALTER ROLE supabase_auth_admin PASSWORD ${q(dbPassword)};GRANT anon,authenticated,service_role TO authenticator;CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION supabase_auth_admin;GRANT ALL ON SCHEMA auth TO supabase_auth_admin;GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;`);
 const authEnv=envFile('auth-private',{GOTRUE_API_HOST:'0.0.0.0',GOTRUE_API_PORT:9999,API_EXTERNAL_URL:apiOrigin+'/auth/v1',GOTRUE_DB_DRIVER:'postgres',GOTRUE_DB_DATABASE_URL:'postgres://supabase_auth_admin:'+dbPassword+'@'+names.db+':5432/postgres?sslmode=disable',GOTRUE_SITE_URL:origin,GOTRUE_URI_ALLOW_LIST:origin+'/**',GOTRUE_JWT_SECRET:jwtSecret,GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_JWT_ADMIN_ROLES:'service_role',GOTRUE_EXTERNAL_EMAIL_ENABLED:true,GOTRUE_MAILER_AUTOCONFIRM:true,GOTRUE_SMTP_HOST:names.mail,GOTRUE_SMTP_PORT:1025,GOTRUE_SMTP_ADMIN_EMAIL:'test@example.invalid',GOTRUE_DISABLE_SIGNUP:true});
 create('mail');docker(['start',names.mail]);create('auth',['--env-file',authEnv]);docker(['start',names.auth]);
 const kong=path.join(root,'kong.yml');fs.writeFileSync(kong,`_format_version: "2.1"\nservices:\n  - name: auth\n    url: http://${names.auth}:9999\n    routes:\n      - name: auth\n        paths: ["/auth/v1/"]\n        strip_path: true\n  - name: rest\n    url: http://${names.rest}:3000\n    routes:\n      - name: rest\n        paths: ["/rest/v1/"]\n        strip_path: true\n`);
 create('rest',['--env-file',envFile('rest-private',{PGRST_DB_URI:'postgres://authenticator:'+dbPassword+'@'+names.db+':5432/postgres',PGRST_DB_SCHEMAS:'public',PGRST_DB_ANON_ROLE:'anon',PGRST_JWT_SECRET:jwtSecret,PGRST_SERVER_PORT:3000})]);
 create('gateway',['--env','KONG_DATABASE=off','--env','KONG_DECLARATIVE_CONFIG=/home/kong/kong.yml','--env','KONG_PROXY_LISTEN=0.0.0.0:8000','--env','KONG_ADMIN_LISTEN=off','--mount','type=bind,source='+kong+',target=/home/kong/kong.yml,readonly','--publish','127.0.0.1:'+ports.api+':8000']);docker(['start',names.gateway]);
 await until(async()=>{const r=await api('/auth/v1/health');return r.status===200;},'genuine GoTrue Auth ready');checkpoint('real-auth-ready');
 // Preserve the actual Auth schema/users. Replace only the snapshot's explicit stubs.
 let schema=fs.readFileSync(process.argv[2],'utf8');assert.doesNotMatch(schema,/^COPY .*FROM stdin;|^INSERT INTO /m);
 schema=schema.replace('CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);','').replace(/^CREATE ROLE (anon|authenticated|service_role)( BYPASSRLS)?;\r?$/gm,'');
 const authHelpers=schema.match(/CREATE OR REPLACE FUNCTION auth\.(?:uid|role)\(\)[\s\S]*?AS \$function\$[\s\S]*?\$function\$\s*;/g);assert.equal(authHelpers?.length,2,'exact two reviewed Auth helper definitions');
 for(const helper of authHelpers){adminSql(helper);schema=schema.replace(helper,'');}
 // Explicit installer access required by genuine Auth ownership, not API access.
 adminSql('GRANT USAGE ON SCHEMA auth TO postgres;GRANT REFERENCES ON auth.users TO postgres;');
 sql(schema);
 for(const file of ['20260728000000_rpc_create_invoice_with_items.sql','20260825130000_rpc_update_invoice_paid_floor_guard.sql',...require('./financial-security-migration-set.cjs')])sql(fs.readFileSync('supabase/migrations/'+file,'utf8').replace(/^SELECT pg_notify\([^\n]*\);\r?$/gm,''));
 // Fingerprints are asserted exactly; no approved hashes/guards are changed.
 result.schema=require('./workspace-reply-supabase-schema.cjs')({sql,adminSql});
 sql(fs.readFileSync('supabase/migrations/20261028120000_payment_import_rejected_row_capacity.sql','utf8'));const importerBefore=sql("select md5(pg_get_functiondef('public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure));");
 sql(fs.readFileSync('supabase/migrations/20261103090000_workspace_reply_verification.sql','utf8'));
 result.executionRoles=JSON.parse(sql("select json_build_object('postgresSuperuser',(select rolsuper from pg_roles where rolname='postgres'),'serviceBypassRls',(select rolbypassrls from pg_roles where rolname='service_role'),'authUserColumns',(select count(*) from information_schema.columns where table_schema='auth' and table_name='users'));"));
 check('actual managed postgres is not superuser',result.executionRoles.postgresSuperuser===false);check('genuine Auth users schema retained',result.executionRoles.authUserColumns>20);
 check('F14 importer unchanged by new migration',sql("select md5(pg_get_functiondef('public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure));")===importerBefore);
 docker(['start',names.rest]);await until(async()=>{const r=await api('/rest/v1/');return r.status===200;},'real PostgREST ready');
 for(const role of ['owner','admin','member','outsider']){const r=await api('/auth/v1/admin/users',{method:'POST',body:{email:role+'@example.test',password,email_confirm:true}});assert.equal(r.status,200,'real Auth synthetic user creation');users[role]=r.data.id;}
 const org=crypto.randomUUID();sql(`insert into public.organizations(id,name) values('${org}','Disposable integration');insert into public.workspaces(id,name,organization_id) values('${w}','Reply integration','${org}'),('${w2}','Other integration','${org}');insert into public.workspace_members(workspace_id,user_id,role) values('${w}','${users.owner}','owner'),('${w}','${users.admin}','admin'),('${w}','${users.member}','member'),('${w2}','${users.outsider}','owner');insert into public.settings(workspace_id,timezone,email_provider,auto_send_reminders) values('${w}','UTC','resend',false),('${w2}','UTC','resend',false);`);
 for(const item of created){const portsBound=JSON.parse(docker(['inspect','--format','{{json .HostConfig.PortBindings}}',item.name]));check('loopback-only bindings '+item.type,!portsBound||Object.values(portsBound).flat().every(p=>p.HostIp==='127.0.0.1'));}
 check('isolated Docker network',docker(['network','inspect','--format','{{.Internal}}',network])==='true');
 checkpoint('schema-and-real-users-ready');
 // Actual Next.js dev server; only outbound provider transport is faked.
 mailServer=http.createServer(async(req,res)=>{let body='';for await(const c of req)body+=c;outbox.push(JSON.parse(body));res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({id:crypto.randomUUID()}));});await new Promise(r=>mailServer.listen(ports.mail,'127.0.0.1',r));
 const guard=path.join(root,'local-provider-only.cjs');fs.writeFileSync(guard,`const realFetch=global.fetch;global.fetch=(value,init)=>{const u=new URL(typeof value==='string'||value instanceof URL?value:value.url);if(u.hostname==='api.resend.com'&&u.pathname==='/emails')return realFetch(${JSON.stringify(mailOrigin+'/emails')},init);if(!${JSON.stringify([origin,apiOrigin,mailOrigin])}.includes(u.origin))throw Error('External request blocked in local integration');return realFetch(value,init);};`);
 const appEnv={...env,NODE_ENV:'development',NEXT_TELEMETRY_DISABLED:'1',NODE_OPTIONS:'--require='+guard,NEXT_PUBLIC_SUPABASE_URL:apiOrigin,NEXT_PUBLIC_SUPABASE_ANON_KEY:anon,SUPABASE_SERVICE_ROLE_KEY:service,RESEND_API_KEY:'re_fixture_only',NEXT_PUBLIC_APP_URL:origin,ARREXIA_EMAIL_FROM:'Arrexia <verification@example.invalid>',NEXT_PUBLIC_PADDLE_ENV:'sandbox'};
 app=cp.spawn(process.execPath,[require.resolve('next/dist/bin/next'),'dev','--webpack','--hostname','127.0.0.1','--port',String(ports.app)],{env:appEnv,windowsHide:true,stdio:['ignore','pipe','pipe']});app.stdout.on('data',c=>appLog+=clean(c.toString()));app.stderr.on('data',c=>appLog+=clean(c.toString()));result.appLog=path.join(root,'next-app.log');
 await until(async()=>{const r=await fetch(origin+'/login');return r.status===200;},'actual Next app ready',240);checkpoint('actual-next-ready');
 const profile=path.join(root,'chrome');browser=cp.spawn(process.argv[3],['--headless=new','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--no-first-run','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'about:blank'],{env,windowsHide:true,stdio:'ignore'});await until(()=>fs.existsSync(path.join(profile,'DevToolsActivePort')),'Chrome endpoint');
 const debugPort=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0],targets=await(await fetch('http://127.0.0.1:'+debugPort+'/json/list')).json();socket=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise(r=>socket.addEventListener('open',r));
 socket.addEventListener('message',e=>{const d=JSON.parse(e.data);if(d.id){const p=pending.get(d.id);pending.delete(d.id);d.error?p.reject(Error('CDP command failed')):p.resolve(d.result);}else if(d.method==='Fetch.requestPaused'){const allowed=[origin,apiOrigin].includes(new URL(d.params.request.url).origin);cdp(allowed?'Fetch.continueRequest':'Fetch.failRequest',{requestId:d.params.requestId,...(allowed?{}:{errorReason:'BlockedByClient'})});}});await cdp('Page.enable');await cdp('Runtime.enable');await cdp('Network.enable');await cdp('Fetch.enable',{patterns:[{urlPattern:'*'}]});
 await login('owner');check('actual owner Settings management',await evaluate('!!document.querySelector("input[name=replyAddress]")'));await request('first@example.test');await screenshots('actual-settings');const first=latest();await confirm(first,true);check('committed public activation',(await replyState()).active==='first@example.test');await confirm(first,false);
 await login('admin');age();await request('replacement@example.test');const stale=latest();check('replacement preserves verified address',(await replyState()).active==='first@example.test');age();await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Resend verification').click()");await until(()=>Promise.resolve(latest()!==stale),'real resend action');const expired=latest();await confirm(stale,false);
 sql("update public.workspace_reply_requests set created_at=clock_timestamp()-interval '2 minutes',expires_at=clock_timestamp()-interval '1 second' where state='pending';");await confirm(expired,false);
 await login('admin');await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Cancel pending verification').click()");await until(async()=>!(await replyState()).pending,'real cancel action');check('admin cancellation retains verified address',(await replyState()).active==='first@example.test');
 await login('member');check('ordinary member management UI denied',await evaluate('!document.querySelector("input[name=replyAddress]")'));
 const manifest=JSON.parse(fs.readFileSync('.next/dev/server/server-reference-manifest.json','utf8'));let actionId;for(const [id,v] of Object.entries(manifest.node))if(v.exportedName==='requestReplyAddress')actionId=id;
 assert.ok(actionId,'actual compiled Next action identity');
 const forged=async workspace=>evaluate(`fetch(${JSON.stringify(settingsUrl())},{method:'POST',headers:{'Content-Type':'application/json','Next-Action':${JSON.stringify(actionId)}},body:JSON.stringify([${JSON.stringify(workspace)},'forged@example.test'])}).then(r=>r.text())`);
 const count=outbox.length;await forged(w);check('ordinary member forged server action denied',outbox.length===count&&!(await replyState()).pending);
 await login('owner');await forged(w2);check('cross-workspace forged action denied',outbox.length===count&&sql('select count(*) from public.workspace_reply_requests where workspace_id='+q(w2))==='0');
 const session=await api('/auth/v1/token?grant_type=password',{token:anon,method:'POST',body:{email:'member@example.test',password}});assert.equal(session.status,200);secrets.push(session.data.access_token);
 for(const token of [anon,session.data.access_token])for(const endpoint of ['/rest/v1/workspace_reply_requests?select=token_hash','/rest/v1/workspace_reply_addresses?select=*']){const r=await api(endpoint,{token});check('real API private read denied',r.status===401||r.status===403);}
 for(const token of [anon,session.data.access_token]){
  let r=await api('/rest/v1/workspace_reply_addresses?workspace_id=eq.'+w,{token,method:'PATCH',body:{verified_address:'forged@example.test'}});check('real API mutation denied',r.status===401||r.status===403);
  r=await api('/rest/v1/rpc/rpc_workspace_reply',{token,method:'POST',body:{p_workspace:w,p_actor:users.owner,p_operation:'request',p_address:'forged@example.test',p_token_hash:'a'.repeat(64)}});check('real API privileged RPC denied',[401,403,404].includes(r.status));
 }
 for(const role of ['anon','authenticated']){
  check('direct database role established '+role,sql('set role '+role+';select current_user;')===role);
  for(const command of ['select token_hash from public.workspace_reply_requests;',"update public.workspace_reply_addresses set verified_address='forged@example.test';",`select public.rpc_workspace_reply('${w}','${users.owner}','request','forged@example.test','${'a'.repeat(64)}');`]){let denied=false;try{sql('set role '+role+';'+command);}catch(e){denied=/permission denied/.test(e.message);}check('direct database privilege denial '+role,denied);}
 }
 const rejected=await fetch(origin+'/api/reply-verification',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspace:w,token:'a'.repeat(43),address:'forged@example.test'})});check('public POST rejects address edits',rejected.status===400);check('routing remains bound to stored address',(await replyState()).active==='first@example.test');
 const verificationTokens=outbox.map(m=>new URLSearchParams(new URL(m.text.match(/http:\/\/127\.0\.0\.1:[0-9]+\/reply-verification#[^\s]+/)[0]).hash.slice(1)).get('token'));
 check('verification tokens absent from actual Next logs',verificationTokens.every(token=>!appLog.includes(token)));
 fs.writeFileSync(result.appLog,clean(appLog));result.integrationComplete=true;checkpoint('integration-passed');
 }catch(e){result.error=clean(e.message);process.exitCode=1;checkpoint('failed');}
 finally{
  if(socket){try{await cdp('Browser.close');}catch{}socket.close();}else if(browser)browser.kill();
  if(app){if(app.exitCode===null){try{cp.execFileSync('taskkill',['/PID',String(app.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});}catch{}}await sleep(1000);fs.writeFileSync(path.join(root,'next-app.log'),clean(appLog));}if(mailServer)await new Promise(r=>mailServer.close(r));
  for(const item of [...created].reverse()){
   try{const log=cp.spawnSync('docker',['--context','desktop-linux','logs',item.name],{env,encoding:'utf8',windowsHide:true,maxBuffer:24*1024*1024});fs.writeFileSync(path.join(root,item.type+'.log'),clean((log.stdout||'')+(log.stderr||'')));}catch{}
   try{docker(['stop','--time','10',item.name]);}catch{}
  }
  result.resourcesStopped=created.every(item=>docker(['inspect','--format','{{.State.Running}}',item.name])==='false');
  if(before){result.existingAfter=existing();result.existingUnchanged=JSON.stringify(before)===JSON.stringify(result.existingAfter);}
  fs.writeFileSync(path.join(root,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({root,integrationComplete:result.integrationComplete,checks:result.checks.length,error:result.error,resourcesStopped:result.resourcesStopped,existingUnchanged:result.existingUnchanged}));
 }
})();

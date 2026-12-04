// Local hydrated React + real disposable DB; fake auth/mail and Next transport.
// No Next app server, env files, production credentials or external requests.
// node scripts/tests/workspace-reply-browser.cjs <schema-only.sql> <installed-chrome.exe>
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),http=require('node:http'),vm=require('node:vm'),assert=require('node:assert/strict');
const {exe,env}=require('./local-postgres-config.cjs'),ts=require('typescript'),React=require('react');
const {renderToString}=require('react-dom/server');
const {preserveCapturedBodies}=require('./f14-reviewed-baseline.cjs');
const root=fs.mkdtempSync('D:/arrexia/reply-browser-test-'),data=path.join(root,'data');
const w='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002',owner='00000000-0000-0000-0000-000000000011';
const results={root,checks:[],screenshots:[],privacy:{confirmationPosts:0,externalRequests:0,browserErrors:0},limits:['React hydrated with actual component and actual handlers over a fake Next transport; not a full Next deployment or hosted Auth/PostgREST rehearsal.']};
let port,started=false,server,browser,socket,origin,failMail=false;const outbox=[];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let n=0;n<100;n++){if(await fn())return;await sleep(50);}throw Error('Timed out: '+label);}
const sql=s=>cp.execFileSync(exe('psql'),['-X','-q','-h','127.0.0.1','-p',String(port),'-U','postgres','-d','postgres','-At','-v','ON_ERROR_STOP=1'],{input:preserveCapturedBodies(s),encoding:'utf8',env,windowsHide:true,stdio:'pipe',maxBuffer:16*1024*1024}).trim();
const quote=s=>s==null?'null':"'"+String(s).replaceAll("'","''")+"'";
async function rpc(input){try{return {data:JSON.parse(sql(`set role service_role;select public.rpc_workspace_reply(${[input.p_workspace,input.p_actor,input.p_operation,input.p_address,input.p_token_hash].map(quote).join(',')});`)),error:null};}catch{return {data:null,error:{message:'fixture RPC failed'}};}}
const load=(file,stubs={})=>{const m={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX}}).outputText,{module:m,exports:m.exports,require:n=>n in stubs?stubs[n]:require(n),URL,URLSearchParams,Response,TextDecoder,console},{filename:file});return m.exports;};
const core=load('lib/email/workspaceReplyVerification.ts');
function services(role='owner'){
 const api=load('lib/email/workspaceReply.server.ts',{'server-only':{},'@/lib/auth/server':{requireWorkspaceForApi:async workspace=>role==='none'||workspace!==w?{ok:false}:{ok:true,user:{id:owner},membership:{role}}},'@/lib/supabase/admin':{supabaseAdmin:()=>({rpc:(_name,input)=>rpc(input)})},'@/lib/config/appUrl':{getConfiguredAppUrl:()=>origin},'@/lib/email/identityConfig':{getEmailIdentity:()=>({replyTo:'support@example.invalid'})},'@/lib/email/sendEmail':{sendEmail:async message=>{if(failMail)return {success:false};outbox.push(message);return {success:true};}},'./workspaceReplyVerification':core});
 return api;
}
const actions=role=>load('app/[workspaceId]/settings/reply-actions.ts',{'next/cache':{revalidatePath(){}},'@/lib/email/workspaceReply.server':services(role)});
const component=require('./feedback-presentation-fixtures.cjs').load('components/settings/WorkspaceReplySettings.tsx',{'@/app/[workspaceId]/settings/reply-actions':{}}).WorkspaceReplySettings;
async function freePort(){return new Promise(r=>{const s=http.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});}
let id=0;const pending=new Map();
function cdp(method,params={}){return new Promise((resolve,reject)=>{const i=++id;pending.set(i,{resolve,reject});socket.send(JSON.stringify({id:i,method,params}));});}
async function evaluate(expression){const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error('Browser evaluation failed');return r.result.value;}
async function navigate(url){await cdp('Page.navigate',{url});await until(()=>evaluate('document.readyState === "complete"'),'document loaded');}
const text=()=>evaluate('document.body.innerText');
const status=()=>services().replyRpc({p_workspace:w,p_actor:owner,p_operation:'status'});
const age=()=>sql("update public.workspace_reply_requests set created_at=clock_timestamp()-interval '2 minutes';");
const latest=()=>outbox.at(-1).text.match(/http:\/\/127\.0\.0\.1:[0-9]+\/reply-verification#[^\s]+/)[0];
const check=(name,condition)=>{assert.ok(condition,name);results.checks.push(name);};
async function settings(role='owner'){
 await cdp('Network.setCookie',{name:'fixture-role',value:role,url:origin});await navigate(origin+'/settings');await until(()=>evaluate('window.__HYDRATED === true'),'React hydration');
}
async function button(label){await evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes(${JSON.stringify(label)})).click()`);await until(()=>evaluate("!document.querySelector('form button')?.disabled"),'action finished');}
async function request(address){await evaluate(`(()=>{const input=document.querySelector('input[name=replyAddress]');input.closest('details').open=true;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(address)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('Send verification email');}
async function confirm(url,success){const before=await status(),posts=results.privacy.confirmationPosts;await cdp('Network.clearBrowserCookies');await navigate(url);await until(()=>evaluate('!document.querySelector("#confirm").disabled'),'confirmation ready');check('GET does not activate',(await status()).active===before.active);await evaluate('document.querySelector("#confirm").click();document.querySelector("#confirm").click()');await until(()=>evaluate('document.querySelector("#message").textContent.length>0'),'confirmation result');check(success?'public confirmation succeeds':'invalid token rejected',(await text()).includes(success?'Address verified':'invalid, expired'));check('double click makes one POST',results.privacy.confirmationPosts===posts+1);}
async function snapshots(name){for(const width of [320,390,1280])for(const dark of [false,true]){
 await cdp('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width<500});await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:dark?'dark':'light'}]});
 const measure=await evaluate('({width:innerWidth,scroll:document.documentElement.scrollWidth})');check(`${name} ${width} ${dark?'dark':'light'} no page overflow`,measure.scroll<=measure.width);
 const shot=await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});const file=path.join(root,`${name}-${width}-${dark?'dark':'light'}.png`);fs.writeFileSync(file,Buffer.from(shot.data,'base64'));results.screenshots.push(file);
}}
async function bundle(){
 const modules={};
 for(const [name,file] of [['react','react/cjs/react.production.js'],['react/jsx-runtime','react/cjs/react-jsx-runtime.production.js'],['react-dom','react-dom/cjs/react-dom.production.js'],['react-dom/client','react-dom/cjs/react-dom-client.production.js'],['scheduler','scheduler/cjs/scheduler.production.js']]){
  const packageName=file.split('/')[0];modules[name]=fs.readFileSync(path.join(path.dirname(require.resolve(packageName+'/package.json')),file.slice(packageName.length+1)),'utf8');
 }
 for(const [name,file] of Object.entries({ui:'components/settings/WorkspaceReplySettings.tsx',
  '@/app/[workspaceId]/settings/_components/SettingsCard':'app/[workspaceId]/settings/_components/SettingsCard.tsx',
  '@/components/ui/button':'components/ui/button.tsx',
  '@/lib/datetime/formatDateTime':'lib/datetime/formatDateTime.ts'})){
  modules[name]=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 }
 modules['@/app/[workspaceId]/settings/reply-actions']=`async function action(operation,address){const r=await fetch('/fixture-action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({operation,address})});const d=await r.json();window.__setState(d.state);return d.result;}exports.requestReplyAddress=(w,a)=>action('request',a);exports.resendReplyAddress=()=>action('resend');exports.cancelReplyAddress=()=>action('cancel');`;
 const source='const process={env:{NODE_ENV:"production"}};const factories={'+Object.entries(modules).map(([k,v])=>JSON.stringify(k)+':function(module,exports,require){'+v+'\n}').join(',')+'};const cache={};function require(n){if(cache[n])return cache[n].exports;const m={exports:{}};cache[n]=m;factories[n](m,m.exports,require);return m.exports;}'+
 `const React=require('react'),{hydrateRoot}=require('react-dom/client'),UI=require('ui').WorkspaceReplySettings;function App(){const [props,setProps]=React.useState(window.__INITIAL);window.__setState=setProps;React.useEffect(()=>{window.__HYDRATED=true},[]);return React.createElement(UI,props);}hydrateRoot(document.getElementById('root'),React.createElement(App));`;
 return source;
}
(async()=>{try{
 assert.ok(process.argv[2]&&process.argv[3],'Provide schema-only snapshot and installed Chrome executable');
 port=await freePort();cp.execFileSync(exe('initdb'),['-D',data,'-U','postgres','-A','trust','--no-locale','-E','UTF8'],{env,stdio:'pipe',windowsHide:true});
 cp.execFileSync(exe('pg_ctl'),['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-p ${port} -h 127.0.0.1 -c max_worker_processes=0`,'-w','start'],{env,stdio:'ignore',windowsHide:true});started=true;
 const identity=JSON.parse(sql("select json_build_object('directory',current_setting('data_directory'),'address',host(inet_server_addr()),'port',inet_server_port());"));assert.equal(fs.realpathSync(identity.directory),fs.realpathSync(data));assert.equal(identity.address,'127.0.0.1');assert.equal(identity.port,port);
 results.schema=require('./workspace-reply-full-schema.cjs')({sql,data,port,schemaPath:process.argv[2]});
 const org='00000000-0000-0000-0000-000000000021';sql(`insert into public.organizations(id,name) values('${org}','Synthetic reply browser');insert into auth.users(id) values('${owner}');insert into public.workspaces(id,name,organization_id) values('${w}','Synthetic browser','${org}');insert into public.workspace_members(workspace_id,user_id,role) values('${w}','${owner}','owner');`);
 const js=await bundle(),compiler=await require('@tailwindcss/node').compile(fs.readFileSync('app/globals.css','utf8'),{base:path.resolve('app'),onDependency(){}});
 const classes=[...fs.readFileSync('components/settings/WorkspaceReplySettings.tsx','utf8').matchAll(/className="([^"]+)"/g)].flatMap(m=>m[1].split(' '));const css=compiler.build([...classes,'lg:flex','hidden','w-56','shrink-0','min-w-0','flex-1','p-4']);
 server=http.createServer(async(req,res)=>{try{
  const role=req.headers.cookie?.match(/fixture-role=([^;]+)/)?.[1]??'none';
  if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(js);}
  if(req.url==='/fixture-action'){
   let body='';for await(const c of req)body+=c;const input=JSON.parse(body),a=actions(role);
   const result=await (input.operation==='request'?a.requestReplyAddress(w,input.address):input.operation==='resend'?a.resendReplyAddress(w):a.cancelReplyAddress(w));
   const state=await services(role).loadReplySettings(w);res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({result,state:{workspaceId:w,...state}}));
  }
  if(req.url==='/settings'){
   const props={workspaceId:w,...await services(role).loadReplySettings(w)};res.setHeader('Content-Type','text/html');return res.end(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div class="lg:flex"><aside class="hidden lg:flex w-56 shrink-0 p-4">Synthetic workspace sidebar</aside><main class="min-w-0 flex-1 p-4"><div id="root">${renderToString(React.createElement(component,props))}</div></main></div><script>window.__INITIAL=${JSON.stringify(props).replaceAll('<','\\u003c')}</script><script src="/bundle.js"></script></body></html>`);
  }
  let response;
  if(req.url==='/reply-verification')response=await load('app/reply-verification/route.ts').GET();
  else if(req.url==='/api/reply-verification'){
   results.privacy.confirmationPosts++;
   check('confirmation POST has no referrer or account cookies',!req.headers.referer&&!req.headers.cookie);
   let body='';for await(const c of req)body+=c;
   response=await load('app/api/reply-verification/route.ts',{'next/server':{NextResponse:{json:(v,init)=>new Response(JSON.stringify(v),init)}},'@/lib/email/workspaceReply.server':services('none'),'@/lib/email/workspaceReplyVerification':core}).POST(new Request(origin+req.url,{method:'POST',headers:{'content-type':'application/json'},body}));
  }else{res.statusCode=404;return res.end();}
  res.statusCode=response.status;for(const [k,v] of response.headers)res.setHeader(k,v);res.end(await response.text());
 }catch{res.statusCode=500;res.end('Synthetic harness error');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+server.address().port;
 const profile=path.join(root,'chrome');browser=cp.spawn(process.argv[3],['--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--disable-default-apps','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'about:blank'],{env,windowsHide:true,stdio:'ignore'});
 await until(()=>fs.existsSync(path.join(profile,'DevToolsActivePort')),'browser debug endpoint');const debugPort=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];
 const targets=await (await fetch('http://127.0.0.1:'+debugPort+'/json/list')).json();socket=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise(r=>socket.addEventListener('open',r));
 socket.addEventListener('message',event=>{const d=JSON.parse(event.data);if(d.id){const p=pending.get(d.id);pending.delete(d.id);if(d.error)p.reject(Error('CDP command failed'));else p.resolve(d.result);}else if(d.method==='Fetch.requestPaused'){const local=new URL(d.params.request.url).hostname==='127.0.0.1';if(!local)results.privacy.externalRequests++;cdp(local?'Fetch.continueRequest':'Fetch.failRequest',{requestId:d.params.requestId,...(local?{}:{errorReason:'BlockedByClient'})});}else if(d.method==='Runtime.exceptionThrown'||d.method==='Runtime.consoleAPICalled'&&d.params.type==='error')results.privacy.browserErrors++;});
 await cdp('Page.enable');await cdp('Runtime.enable');await cdp('Network.enable');await cdp('Fetch.enable',{patterns:[{urlPattern:'*'}]});
 await settings();check('hydrated empty settings',(await text()).includes('No verified address'));await request('first@example.test');await until(()=>text().then(t=>t.includes('Pending verification')&&t.includes('first@example.test')),'pending UI');
 const first=latest(),before=await status();await cdp('Network.clearBrowserCookies');await navigate(first);await until(()=>evaluate('!document.querySelector("#confirm").disabled'),'GET ready');check('GET retains empty destination',(await status()).active===before.active);check('fragment removed',await evaluate('location.hash === ""'));await snapshots('confirmation');
 await confirm(first,true);check('independent committed activation',(await status()).active==='first@example.test');await confirm(first,false);
 await settings();age();await request('replacement@example.test');const stale=latest();check('replacement retains old address',(await status()).active==='first@example.test');await snapshots('settings-pending');
 age();await button('Resend');await until(()=>Promise.resolve(latest()!==stale),'resend delivered');const expired=latest();await confirm(stale,false);
 sql("update public.workspace_reply_requests set created_at=clock_timestamp()-interval '2 minutes',expires_at=clock_timestamp()-interval '1 second' where state='pending';");await confirm(expired,false);
 await settings();await button('Resend');const cancelled=latest();await button('Cancel');check('cancel clears pending',(await status()).pending===null);await confirm(cancelled,false);
 await settings();age();failMail=true;await request('failed@example.test');await until(()=>text().then(t=>t.includes('Verification delivery failed')),'delivery failure UI');check('failed delivery retains old address',(await status()).active==='first@example.test');failMail=false;
 age();const deliveries=outbox.length;await button('Resend');check('sixth verification attempt is rate limited',outbox.length===deliveries);
 // Advance only synthetic request timestamps for the next independent scenario.
 sql("update public.workspace_reply_requests set created_at=clock_timestamp()-interval '61 minutes';");
 await button('Resend');await until(()=>Promise.resolve(outbox.length===deliveries+1),'fresh replacement delivery');await confirm(latest(),true);await settings();check('verified replacement reflected in hydrated settings',(await text()).includes('failed@example.test')&&(await text()).includes('Verified'));
 await settings('member');check('member has no edit form',await evaluate('!document.querySelector("form")'));
 check('all active verification tokens stored only as digests',sql("select bool_and(token_hash ~ '^[a-f0-9]{64}$') from public.workspace_reply_requests;")==='t');
 check('no external page requests',results.privacy.externalRequests===0);check('no browser hydration/runtime errors',results.privacy.browserErrors===0);
 results.success=true;
}catch(e){results.success=false;results.error=e.message;process.exitCode=1;}finally{
 if(socket){try{await cdp('Browser.close');}catch{}socket.close();}
 if(browser&&!socket)browser.kill();if(server)await new Promise(r=>server.close(r));
 if(started)cp.execFileSync(exe('pg_ctl'),['-D',data,'-m','fast','-w','stop'],{env,stdio:'ignore',windowsHide:true});
 results.clusterStopped=started;fs.writeFileSync(path.join(root,'result.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({root,success:results.success,checks:results.checks.length,screenshots:results.screenshots.length,error:results.error}));
}})();

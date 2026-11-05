const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createRequire}=require('node:module');
const deps=createRequire(require('node:path').resolve('package.json')),ts=deps('typescript');
function load(file,stubs={}){const module={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020}}).outputText,{module,exports:module.exports,require:n=>n in stubs?stubs[n]:deps(n),URL,URLSearchParams,Response,TextDecoder,console},{filename:file});return module.exports;}
test('fake provider receives verification; hash only crosses DB boundary, no token returned',async()=>{
 const {requestReplyVerification}=load('lib/email/workspaceReplyVerification.ts');let sent,stored;
 const result=await requestReplyVerification({workspaceId:'w',actorId:'a',address:'Owner@EXAMPLE.TEST',resend:false},{
  origin:'https://example.test',rpc:async p=>{stored=p;return {active:null,pending:{address:'Owner@example.test',expiresAt:'later',delivery:'pending'}};},
  send:async p=>{sent=p;return {success:true};}
 });
 a.match(stored.p_token_hash,/^[a-f0-9]{64}$/);a.equal(stored.p_operation,'delivery_sent');
 a.equal(sent.to,'Owner@example.test');a.match(sent.text,/https:\/\/example.test\/reply-verification#/);
 a.doesNotMatch(JSON.stringify(result),/token|https:/);a.equal(result.delivery,'sent');
});
test('fake failure, exception and uncertain outcomes are sanitized without losing pending state',async()=>{
 const {requestReplyVerification}=load('lib/email/workspaceReplyVerification.ts');
 for(const send of [async()=>({success:false}),async()=>{throw Error('PRIVATE PROVIDER CONTENT');},async()=>({success:false,uncertain:true})]){
  const ops=[];const result=await requestReplyVerification({workspaceId:'w',actorId:'a',address:'a@example.test',resend:false},{origin:'https://example.test',rpc:async p=>{ops.push(p.p_operation);return {active:'old@example.test',pending:{address:'a@example.test'}};},send});
  a.equal(ops.length,2);a.match(ops[1],/^delivery_(failed|uncertain)$/);a.doesNotMatch(JSON.stringify(result),/PRIVATE/);
 }
});
test('reject invalid addresses and unsafe origins before reservation or provider',async()=>{
 const {requestReplyVerification}=load('lib/email/workspaceReplyVerification.ts');const unavailable=()=>{throw Error('must not execute');};
 for(const address of ['bad','a@example.test\r\nBcc:x@example.test'])await a.rejects(()=>requestReplyVerification({workspaceId:'w',actorId:'a',address,resend:false},{origin:'https://example.test',rpc:unavailable,send:unavailable}));
 await a.rejects(()=>requestReplyVerification({workspaceId:'w',actorId:'a',address:'a@example.test',resend:false},{origin:'http://evil.test',rpc:unavailable,send:unavailable}));
});
test('settings render active, pending, empty, read-only and live routing guidance',()=>{
 const React=deps('react'),render=deps('react-dom/server').renderToStaticMarkup;
 const {WorkspaceReplySettings}=load('components/settings/WorkspaceReplySettings.tsx',{'@/app/[workspaceId]/settings/reply-actions':{requestReplyAddress(){},resendReplyAddress(){},cancelReplyAddress(){}}});
 for(const [state,editable] of [[{active:null,pending:null},true],[{active:'old@example.test',pending:{address:'new@example.test',expiresAt:'2026-11-04T00:00:00Z',delivery:'failed'}},true],[{active:null,pending:null},false]]){
  const html=render(React.createElement(WorkspaceReplySettings,{workspaceId:'w',state,editable}));
  a.match(html,/Once both are installed/);a.match(html,/verified address for customer replies/);a.match(html,/configured billing Reply-To/);a.match(html,/configured collections Reply-To/);a.doesNotMatch(html,/Phase 1|separate rollout/);if(state.active)a.match(html,/old@example.test/);else if(editable)a.match(html,/No verified address/);
  if(state.pending){a.match(html,/new@example.test/);a.match(html,/Resend/);a.match(html,/Cancel/);a.match(html,/failed/);}
  if(!editable)a.doesNotMatch(html,/<form/);
 }
});
test('standalone confirmation GET has no activation or analytics; explicit POST with no token query string',()=>{
 const page=fs.readFileSync('app/reply-verification/route.ts','utf8'),route=fs.readFileSync('app/api/reply-verification/route.ts','utf8');
 a.doesNotMatch(page,/replyRpc|supabase|GoogleAnalytics|Clarity/);a.doesNotMatch(route,/export async function GET/);
 a.match(page,/method: "POST"/);a.match(page,/window.location.hash/);a.match(page,/history.replaceState/);a.match(page,/Content-Security-Policy/);a.match(route,/no-store/);
});
test('server authorization denies every non-admin operation before RPC; database errors sanitized',async()=>{
 for(const role of ['owner','admin','member',null]){
  let calls=0;const api=load('lib/email/workspaceReply.server.ts',{
   'server-only':{},'@/lib/auth/server':{requireWorkspaceForApi:async()=>({ok:true,user:{id:'actor'},membership:{role}})},
   '@/lib/supabase/admin':{supabaseAdmin:()=>({rpc:async()=>{calls++;return {error:{message:'PRIVATE'},data:null};}})},
   '@/lib/config/appUrl':{},'@/lib/email/identityConfig':{},'@/lib/email/sendEmail':{},'./workspaceReplyVerification':{}
  });
  if(['owner','admin'].includes(role))a.equal(await api.requireReplyAdmin('w'),'actor');else await a.rejects(()=>api.requireReplyAdmin('w'));
  a.equal(calls,0);await a.rejects(()=>api.replyRpc({}),e=>!e.message.includes('PRIVATE'));
 }
});
test('confirmation POST validates body, hashes bearer, scopes workspace and sanitizes errors',async()=>{
 const core=load('lib/email/workspaceReplyVerification.ts');let calls=0,last;
 const {POST}=load('app/api/reply-verification/route.ts',{
  'next/server':{NextResponse:{json:(v,init)=>new Response(JSON.stringify(v),{...init,headers:{...init.headers,'Content-Type':'application/json'}})}},
  '@/lib/email/workspaceReply.server':{requireReplyAdmin:async()=> 'authorized-owner',replyRpc:async p=>{calls++;last=p;}},
  '@/lib/email/workspaceReplyVerification':core
 });
 const workspace='00000000-0000-0000-0000-000000000001',token='a'.repeat(43);
 const request=body=>new Request('https://example.test/api/reply-verification',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 for(const body of [{},{workspace,token:'bad'},{workspace:'other',token},{workspace,token,address:'edited@example.test'},{workspace,token,padding:'a'.repeat(2000)}])a.equal((await POST(request(body))).status,400);
 a.equal(calls,0);const result=await POST(request({workspace,token}));a.equal(result.status,200);a.equal(result.headers.get('cache-control'),'no-store');
 a.equal(last.p_workspace,workspace);a.equal(last.p_actor,null);a.equal(last.p_token_hash,core.verificationDigest(token));a.doesNotMatch(await result.text(),/token|workspace/);
});
test('standalone page executes no request until explicit click and clears fragment',async()=>{
 const {GET}=load('app/reply-verification/route.ts');const response=await GET(),html=await response.text();
 a.equal(response.headers.get('cache-control'),'no-store');a.match(response.headers.get('content-security-policy'),/default-src 'none'/);
 const button={disabled:true,addEventListener:(name,fn)=>{button.click=fn;}},message={textContent:''};let requests=0,cleared=false;
 vm.runInNewContext(html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1],{
  URLSearchParams,JSON,window:{addEventListener(){},location:{hash:'#workspace=00000000-0000-0000-0000-000000000001&token='+'a'.repeat(43),pathname:'/reply-verification'},history:{replaceState(){cleared=true;}}},
  document:{getElementById:id=>id==='confirm'?button:message},fetch:async(url,options)=>{requests++;a.equal(options.method,'POST');a.equal(options.credentials,'omit');return {ok:true};}
 });
 a.equal(cleared,true);a.equal(requests,0);a.equal(button.disabled,false);await button.click();a.equal(requests,1);a.match(message.textContent,/Address verified/);a.equal(button.disabled,true);
});

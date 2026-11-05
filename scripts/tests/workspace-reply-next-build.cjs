// Production compilation only. NOT a Supabase or application integration test.
// Uses no .env files or inherited application credentials. The sole permitted
// HTTP endpoint is a fresh loopback server returning 503 (never a database).
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=fs.mkdtempSync('D:/arrexia/reply-next-build-');
const env={};for(const key of ['SystemRoot','WINDIR','SystemDrive','COMSPEC','PATH','Path','PATHEXT','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA'])if(process.env[key]!==undefined)env[key]=process.env[key];
const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const result={root,compiler:process.argv.includes('--webpack')?'webpack':'default',integrationValidated:false};
for(const file of ['.env','.env.local','.env.production','.env.production.local']){
 if(!process.argv.includes('--copy-source')&&fs.existsSync(file))throw Error('Refusing in-place build with an environment file present; values were not read.');
}
let buildRoot=process.cwd();
if(process.argv.includes('--copy-source')){
 buildRoot=path.join(root,'source');fs.mkdirSync(buildRoot);
 // Tracked source only: never export untracked evidence or private operator files.
 const files=cp.execFileSync('git',['ls-files','--cached','-z'],{encoding:'utf8',windowsHide:true}).split('\0').filter(Boolean);
 // Explicit new source files may be included before a review commit. Never sweep
 // untracked evidence into an export or stage files just to make a build pass.
 for(const arg of process.argv.filter(v=>v.startsWith('--extra-source='))){
  const file=arg.slice('--extra-source='.length);
  if(!/^(app|lib|components)\/[A-Za-z0-9_./\[\]-]+\.(ts|tsx|js|jsx)$/.test(file)||file.split('/').some(p=>p==='..'||p.startsWith('.'))||!fs.statSync(file).isFile())throw Error('Invalid explicit source export path');
  if(!files.includes(file))files.push(file);
 }
 const manifest=[];
 for(const file of files){
  if(file.startsWith('..')||path.isAbsolute(file))throw Error('Unexpected export path');
  if(file.split('/').some(part=>part.startsWith('.env')))continue;
  const target=path.join(buildRoot,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(file,target);manifest.push({file,sha256:sha(file)});
 }
 fs.writeFileSync(path.join(root,'source-manifest.json'),JSON.stringify(manifest,null,2));
 console.log(JSON.stringify({phase:'copy-installed-dependencies',root}));
 fs.cpSync(fs.realpathSync('node_modules'),path.join(buildRoot,'node_modules'),{recursive:true,dereference:true,errorOnExist:true,force:false});
 result.sourceCopy=buildRoot;result.sourceFiles=manifest.length;
}
const configHash=sha(path.join(buildRoot,'tsconfig.json'));
const guard=path.join(root,'deny-network.cjs');
fs.writeFileSync(guard,`
const allowed=process.env.ARREXIA_BUILD_ONLY_ORIGIN;
function verify(value){if(new URL(value).origin!==allowed)throw Error('Non-fixture network request blocked during build');}
const fetch=global.fetch;global.fetch=(url,options)=>{verify(typeof url==='string'||url instanceof URL?url:url.url);return fetch(url,options);};
for(const name of ['node:http','node:https']){const mod=require(name);const request=mod.request;mod.request=function(...args){const x=args[0];const u=typeof x==='string'||x instanceof URL?new URL(x):new URL((x.protocol||${JSON.stringify('http:')})+'//'+(x.hostname||x.host||'localhost')+':'+(x.port||80)+(x.path||'/'));verify(u);return request.apply(this,args);};mod.get=function(...args){const req=mod.request(...args);req.end();return req;};}
const dns=require('node:dns');const lookup=dns.lookup;dns.lookup=function(host,...args){if(host!=='127.0.0.1'&&host!=='localhost')throw Error('External DNS blocked during build');return lookup.call(this,host,...args);};
`);
const deny=http.createServer((_req,res)=>{res.writeHead(503,{'Content-Type':'application/json'});res.end('{"error":"build-only; no backend"}');});
deny.listen(0,'127.0.0.1',async()=>{
 try{
  const origin='http://127.0.0.1:'+deny.address().port;
  const key=role=>Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')+'.'+Buffer.from(JSON.stringify({role,iss:'local-build-only',exp:4102444800})).toString('base64url')+'.local-build-noncredential';
  Object.assign(env,{NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',NODE_OPTIONS:'--require='+guard,ARREXIA_BUILD_ONLY_ORIGIN:origin,NEXT_PUBLIC_SUPABASE_URL:origin,NEXT_PUBLIC_SUPABASE_ANON_KEY:key('anon'),SUPABASE_SERVICE_ROLE_KEY:key('service_role'),NEXT_PUBLIC_APP_URL:origin,ARREXIA_EMAIL_FROM:'Arrexia <build@example.invalid>'});
  const log=fs.openSync(path.join(root,'build.log'),'wx');
  const run=argv=>new Promise((resolve,reject)=>{const child=cp.spawn(process.execPath,argv,{cwd:buildRoot,env,windowsHide:true,stdio:['ignore',log,log]});child.once('error',reject);child.once('exit',code=>resolve(code));});
  result.buildExit=await run([path.join(fs.realpathSync(path.join(buildRoot,'node_modules')),'next/dist/bin/next'),'build',...(result.compiler==='webpack'?['--webpack']:[])]);
  if(result.buildExit===0)result.postbuildExit=await run(['scripts/remove-sourcemaps.js']);
  fs.closeSync(log);result.tsconfigUnchanged=sha(path.join(buildRoot,'tsconfig.json'))===configHash;
  result.success=result.buildExit===0&&result.postbuildExit===0&&result.tsconfigUnchanged;
  if(!result.success)process.exitCode=1;
 }catch(e){result.success=false;result.error=e.message;process.exitCode=1;}
 finally{deny.close();fs.writeFileSync(path.join(root,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));}
});

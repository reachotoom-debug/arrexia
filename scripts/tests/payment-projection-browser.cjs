// Render the real display components with synthetic data and local CSS.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {spawn}=require("node:child_process");
const {pathToFileURL}=require("node:url");
const {setTimeout:delay}=require("node:timers/promises");
const {compile}=require("@tailwindcss/node");
const {load,h,renderToStaticMarkup,root}=require("./feedback-presentation-fixtures.cjs");

async function main(){
 const directory=fs.mkdtempSync(path.join(root,"tmp","payment-projection-browser-"));
 const {EstimatedPaymentDate,WeeklyProjectedReceipts}=load("components/collections/PaymentProjectionDisplays.tsx");
 const {PaymentCommitmentSummary}=load("components/collections/PaymentCommitmentSummary.tsx");
 const {projectionWeeks}=load("lib/dashboard/paymentProjection.ts");
 const weeks=projectionWeeks("2027-02-26");
 weeks[0].promised=1234567890123456;
 weeks[0].estimated=1001;
 weeks[0].total=1234567890124457;
 const exclusions={held:1,needsReview:1,pastPromises:1};
 const fixtures=[
   ["invoice",h("div",null,
     h("dl",null,h("dt",null,"Contractual due date"),h("dd",null,"1 March 2027"),
       h(EstimatedPaymentDate,{estimate:{date:"2027-03-03",count:5,start:"2026-02-26",end:"2027-02-26"}})),
     h(PaymentCommitmentSummary,{commitment:{state:"active",currency:"JOD",amount:"100",date:"2027-03-05"}}))],
   ["insufficient",h("dl",null,h(EstimatedPaymentDate,{estimate:{date:null,count:4,start:"2026-02-26",end:"2027-02-26"}}))],
   ["jod",h(WeeklyProjectedReceipts,{currency:"JOD",projection:{state:"ready",weeks,unprojected:1500,exclusions}})],
   ["usd",h(WeeklyProjectedReceipts,{currency:"USD",projection:{state:"ready",weeks:projectionWeeks("2027-02-26"),unprojected:0,exclusions:{held:0,needsReview:0,pastPromises:0}}})],
   ["unavailable",h(WeeklyProjectedReceipts,{currency:"EUR",projection:{state:"unavailable",reason:"hold_limit"}})],
 ];
 const markup=fixtures.map(([name,node])=>`<div data-fixture="${name}" class="mb-4">${renderToStaticMarkup(node)}</div>`).join("");
 const compiler=await compile(fs.readFileSync(path.join(root,"app/globals.css"),"utf8"),{base:path.join(root,"app"),onDependency:()=>{}});
 const css=compiler.build([...markup.matchAll(/class="([^"]*)"/g)].flatMap(m=>m[1].split(/\s+/)).concat(["p-4"]));
 const content=`<!doctype html><style>${css}</style><main class="p-4">${markup}</main>`;
 const fixture=path.join(directory,"fixture.html");
 fs.writeFileSync(fixture,`<!doctype html><meta http-equiv="Content-Security-Policy"
 content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'">
 <pre id="result">pending</pre><script>
 const html=${JSON.stringify(content).replaceAll("<","\\u003c")};
 Promise.all([390,1280].map(width=>new Promise(resolve=>{
   const frame=document.createElement('iframe');
   frame.style.cssText='display:block;border:0;width:'+width+'px;height:1200px';
   frame.onload=()=>{
     const doc=frame.contentDocument;
     const find=name=>doc.querySelector('[data-fixture="'+name+'"]');
     const invoice=find('invoice').textContent, insufficient=find('insufficient').textContent;
     const jod=find('jod'), usd=find('usd'), unavailable=find('unavailable');
     const scroll=jod.querySelector('[role=region]');
     resolve({width:frame.contentWindow.innerWidth, fits:doc.documentElement.scrollWidth<=width,
       distinct:invoice.includes('Contractual due date')&&invoice.includes('Estimated payment date')&&
         invoice.includes('Customer promised JOD')&&invoice.includes('Estimated—not a customer promise.')&&
         invoice.includes('5 qualifying invoices')&&/2026/.test(invoice),
       insufficient:insufficient.includes('Unavailable')&&insufficient.includes('4 qualifying invoices'),
       separate:jod.textContent.includes('Weekly projected receipts (JOD)')&&jod.textContent.includes('Customer promised')&&
         jod.textContent.includes('Estimated')&&jod.textContent.includes('1,234,567,890,123.456')&&
         usd.textContent.includes('Weekly projected receipts (USD)')&&usd.textContent.includes('0.00'),
       unavailable:unavailable.textContent.includes('Unavailable')&&unavailable.textContent.includes('50')&&!unavailable.querySelector('table'),
       contained:scroll.clientWidth<=width&&(width!==390||scroll.scrollWidth>scroll.clientWidth)});
   };
   frame.srcdoc=html;
   document.body.append(frame);
 }))).then(result=>document.querySelector('#result').textContent=JSON.stringify(result));
 </script>`);
 const profile=path.join(directory,"profile");
 const edge=process.argv[2]||"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
 const browser=spawn(edge,["--headless=new","--disable-gpu","--disable-background-networking","--disable-component-update",
   "--no-first-run","--host-resolver-rules=MAP * ~NOTFOUND",`--user-data-dir=${profile}`,
   "--remote-debugging-port=0","--remote-debugging-address=127.0.0.1","--window-size=1440,1000",pathToFileURL(fixture).href],{stdio:"ignore"});
 let socket,rows;
 try{
   const portFile=path.join(profile,"DevToolsActivePort");
   for(let i=0;i<80&&!fs.existsSync(portFile);i++) await delay(150);
   const [port]=fs.readFileSync(portFile,"utf8").trim().split(/\r?\n/);
   assert.match(port,/^\d+$/);
   const pages=await(await fetch(`http://127.0.0.1:${port}/json/list`,{signal:AbortSignal.timeout(3500)})).json();
   const page=pages.find(target=>target.type==="page"&&target.url.endsWith("/fixture.html"));
   assert.ok(page,"Offline fixture target missing");
   socket=new WebSocket(`ws://127.0.0.1:${port}${new URL(page.webSocketDebuggerUrl).pathname}`);
   await new Promise((resolve,reject)=>{
     socket.addEventListener("open",resolve,{once:true});
     socket.addEventListener("error",reject,{once:true});
   });
   for(let id=1;id<=40;id++){
     const value=await new Promise((resolve,reject)=>{
       const timer=setTimeout(()=>reject(Error("Offline browser evaluation timed out")),3000);
       const handler=event=>{
         const reply=JSON.parse(event.data);
         if(reply.id!==id)return;
         clearTimeout(timer);
         socket.removeEventListener("message",handler);
         resolve(reply.result?.result?.value);
       };
       socket.addEventListener("message",handler);
       socket.send(JSON.stringify({id,method:"Runtime.evaluate",params:{expression:"document.querySelector('#result')?.textContent",returnByValue:true}}));
     });
     if(value&&value!=="pending"){rows=JSON.parse(value);break;}
     await delay(100);
   }
   fs.writeFileSync(path.join(directory,"results.json"),JSON.stringify(rows??null,null,2));
 }finally{
   if(socket)socket.close();
   browser.kill();
 }
 assert.deepEqual(rows?.map(row=>row.width),[390,1280]);
 for(const {width,...checks} of rows){
   assert.ok(Object.values(checks).every(Boolean),JSON.stringify({width,...checks}));
   console.log(`Offline estimate and projection UI at ${width}px passed`);
 }
 console.log("Synthetic evidence: "+directory);
}
main().catch(error=>{console.error(error);process.exitCode=1;});

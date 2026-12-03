// Real component markup and project CSS in an offline Edge fixture.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { setTimeout: delay } = require("node:timers/promises");
const { compile } = require("@tailwindcss/node");
const { load, h, renderToStaticMarkup, actionData, root } = require("./feedback-presentation-fixtures.cjs");

async function main() {
  const directory = fs.mkdtempSync(path.join(root, "tmp", "payment-commitments-browser-"));
  const { PaymentCommitmentPanel } = load("app/[workspaceId]/invoices/[invoiceId]/_components/PaymentCommitmentPanel.tsx", {
    "../paymentCommitmentActions": { savePaymentCommitment: () => { throw Error("Offline fixture"); } },
  });
  const { DailyActionCenterView } = load("app/[workspaceId]/actions/_components/DailyActionCenterView.tsx");
  const shared = {
    workspaceId:"synthetic", invoiceId:"synthetic-invoice", canManage:true, canSetTerms:true, currency:"JOD",
    payments:[{id:"40000000-0000-4000-8000-000000000001", date:"2026-12-03", amount:"29.873"}],
  };
  const terms = {
    state:"partial", commitmentId:"30000000-0000-4000-8000-000000000001", sequence:2, termsVersion:1, date:"2026-12-14",
    amount:"123456789012345.123",currency:"JOD", attributed:"29.873", fulfilledOn:null,
  };
  const [first, second] = actionData.collectionActions;
  const fixtures = [
    ["owner", h(PaymentCommitmentPanel, {...shared, commitment:terms})],
    ["member", h(PaymentCommitmentPanel, {...shared, commitment:terms, canManage:false})],
    ["empty", h(PaymentCommitmentPanel, {...shared, commitment:{state:"none"}})],
    ["unavailable", h(PaymentCommitmentPanel, {...shared, commitment:{state:"unavailable"}})],
    ["actions", h(DailyActionCenterView, {
      workspaceId:"synthetic", data:actionData, greeting:"03 December 2026",
      holds:Object.fromEntries(actionData.collectionActions.map((row,i)=>[row.id,i===0?"held":"clear"])),
      commitments:{ [first.id]:terms, [second.id]:{state:"unavailable"} },
      pagination:{currentPage:1,totalPages:1,totalItems:actionData.collectionActions.length,pageSize:10},
    })],
  ];
  const markup = fixtures.map(([name, node]) => `<section data-fixture="${name}" class="mb-4">${renderToStaticMarkup(node)}</section>`).join("");
  const compiler = await compile(fs.readFileSync(path.join(root,"app/globals.css"),"utf8"),
    { base:path.join(root,"app"),onDependency:()=>{} });
  const css = compiler.build([...markup.matchAll(/class="([^"]*)"/g)].flatMap(m=>m[1].split(/\s+/)).concat(["p-4"]));
  const inner = `<!doctype html><meta name="viewport" content="width=device-width"><style>${css}</style><main class="p-4">${markup}</main>`;
  const fixture = path.join(directory,"fixture.html");
  fs.writeFileSync(fixture,`<!doctype html>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'; form-action 'none'">
    <body><pre id="result">pending</pre><script>
    const html = ${JSON.stringify(inner).replaceAll("<","\\u003c")};
    const checks = [390,1280].map(width => new Promise(resolve => {
      const frame=document.createElement('iframe');
      frame.style.cssText='display:block;border:0;width:'+width+'px;height:1000px';
      frame.onload=()=>{
        try {
          const doc=frame.contentDocument;
          const section=name=>doc.querySelector('[data-fixture="'+name+'"]');
          for(const el of section('owner').querySelectorAll('details')) el.open=true;
          const owner=section('owner'), member=section('member'), empty=section('empty'), unavailable=section('unavailable');
          const actions=section('actions'), table=actions.querySelector('table');
          let scroller=table;
          while(scroller && frame.contentWindow.getComputedStyle(scroller).overflowX!=='auto') scroller=scroller.parentElement;
          const order=[...table.querySelectorAll('a[href*="/invoices/"]')].map(a=>a.textContent.trim());
          resolve({
            width: frame.contentWindow.innerWidth,
            fits: doc.documentElement.scrollWidth <= width,
            formsFit: [...owner.querySelectorAll('form')].every(form=>form.scrollWidth<=form.clientWidth+1),
            confirmations: owner.querySelectorAll('input[type=checkbox][required]').length,
            amend: owner.innerText.includes('Previously linked payments stay with the prior version.'),
            sameDay: owner.innerText.includes('required for same-day payment'),
            partial: owner.innerText.includes('29.873 verified'),
            memberReadOnly: !member.querySelector('form') && member.innerText.includes('Customer promised'),
            empty: empty.innerText.includes('No customer commitment recorded.'),
            unavailable: !unavailable.querySelector('form') && unavailable.innerText.includes('Customer commitment unavailable.'),
            hold: actions.innerText.includes('Collection hold'),
            summary: actions.innerText.includes('Customer promised JOD') && actions.innerText.includes('Customer commitment unavailable.'),
            tableContained: !!scroller && scroller.clientWidth <= width && (width>400 || scroller.scrollWidth>scroller.clientWidth),
            order,
          });
        } catch (error) { resolve({ width, error: String(error) }); }
      };
      frame.srcdoc=html;
      document.body.append(frame);
    }));
    Promise.all(checks).then(rows=>{ document.querySelector('#result').textContent=JSON.stringify(rows); });
    </script></body>`, "utf8");
  const edge = process.argv[2] || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
  const profile = path.join(directory,"profile");
  const browser = spawn(edge, ["--headless=new","--disable-gpu","--disable-background-networking",
    "--disable-component-update","--no-first-run","--no-default-browser-check","--host-resolver-rules=MAP * ~NOTFOUND",
    `--user-data-dir=${profile}`,"--window-size=1440,1000","--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",pathToFileURL(fixture).href], {stdio:"ignore"});
  let ws, rows;
  try {
    const portFile = path.join(profile,"DevToolsActivePort");
    for (let i=0; i<80 && !fs.existsSync(portFile); i++) await delay(150);
    assert.ok(fs.existsSync(portFile),"Edge did not open its loopback debug port");
    const [port] = fs.readFileSync(portFile,"utf8").trim().split(/\r?\n/);
    assert.match(port,/^\d+$/);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find(target => target.type==="page" && target.url.endsWith("/fixture.html"));
    assert.ok(page,"Offline browser fixture target missing");
    const debuggerPath = new URL(page.webSocketDebuggerUrl).pathname;
    ws = new WebSocket(`ws://127.0.0.1:${port}${debuggerPath}`);
    await new Promise((resolve,reject)=>{
      ws.addEventListener("open",resolve,{once:true});
      ws.addEventListener("error",()=>reject(Error("Edge debug socket failed")),{once:true});
    });
    for (let id=1; id<=40; id++) {
      const value = await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error("Edge evaluation timed out")),3000);
        const onMessage=msg=>{
          const reply=JSON.parse(msg.data);
          if(reply.id!==id) return;
          ws.removeEventListener("message",onMessage);
          clearTimeout(timer);
          resolve(reply.result?.result?.value);
        };
        ws.addEventListener("message",onMessage);
        ws.send(JSON.stringify({id,method:"Runtime.evaluate",params:{expression:"document.querySelector('#result')?.textContent",returnByValue:true}}));
      });
      if(value && value!=="pending") { rows=JSON.parse(value); break; }
      await delay(100);
    }
    fs.writeFileSync(path.join(directory,"results.json"),JSON.stringify(rows ?? null,null,2));
  } finally {
    if(ws) ws.close();
    browser.kill();
  }
  assert.deepEqual(rows?.map(r=>r.width),[390,1280]);
  for (const row of rows) {
    const { width, confirmations, order, ...check } = row;
    assert.deepEqual(Object.values(check),Array(Object.keys(check).length).fill(true),JSON.stringify(row));
    assert.equal(confirmations,2);
    assert.deepEqual(order,Array.from(actionData.collectionActions,item=>item.invoiceNumber));
    console.log(`Offline commitment UI at ${width}px passed`);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});

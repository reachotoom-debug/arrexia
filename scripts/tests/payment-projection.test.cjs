const {test}=require("node:test");
const assert=require("node:assert/strict");
const {load,h,renderToStaticMarkup}=require("./feedback-presentation-fixtures.cjs");
const {estimatePaymentDate,buildSettlementSamples,projectWeeklyReceipts,projectionWeeks,toMinorUnits}
  = load("lib/dashboard/paymentProjection.ts");
const {getObservedSettlements}=load("app/[workspaceId]/dashboard/_utils/dashboardOverviewMetrics.ts");
const {loadInvoicePaymentEstimate,loadWeeklyPaymentProjection}=load("lib/dashboard/loadPaymentProjection.ts");
const {EstimatedPaymentDate,WeeklyProjectedReceipts}=load("components/collections/PaymentProjectionDisplays.tsx");
const make=(id,extra={})=>({id,workspaceId:"w",clientId:"c",currency:"USD",issueDate:"2026-02-15",
  dueDate:"2026-03-02",totalAmount:100,outstanding:0,baseStatus:"sent",clientIsActive:true,...extra});
const payment=(id,date,amount=100,extra={})=>({invoice_id:id,currency:"USD",payment_date:date,created_at:"2026-06-01",status:"paid",amount,...extra});
const today="2027-02-26";
const open=(id,extra)=>make(id,{dueDate:"2027-03-01",outstanding:"100.00",...extra});

test("12-month full-date cohort uses older partials, rejects ambiguity, and preserves the default window",()=>{
  const invoice=make("a");
  const rows=[payment("a","2026-02-20",25),payment("a","2026-02-26",75)];
  assert.equal(getObservedSettlements([invoice],rows,today).size,0);
  const history=[invoice,...["b","c","d","e","invalid","reversal","mixed","outside","foreign","other"].map(id=>make(id,{
    ...(id==="foreign"?{workspaceId:"different"}:id==="other"?{clientId:"other"}:{})
  }))];
  const payments=[...rows,payment("b","2026-03-01"),payment("c","2026-03-01"),payment("d","2026-03-02"),
    payment("e","2026-03-04"),payment("invalid",null),payment("reversal","2026-04-01"),payment("reversal","2026-04-02",-1),
    payment("mixed","2026-04-01"),payment("mixed","2026-04-02",5,{currency:"EUR"}),
    payment("outside","2026-02-25"),payment("foreign","2026-04-01"),payment("other","2026-04-01")];
  const samples=buildSettlementSamples(history,payments,"w","USD",today);
  const estimate=estimatePaymentDate(open("target"),samples,today);
  assert.deepEqual([estimate.date,estimate.count,estimate.start,estimate.end],["2027-02-28",5,"2026-02-26",today]);
  const four=buildSettlementSamples(history.filter(x=>x.id!=="e"),payments,"w","USD",today);
  assert.deepEqual([estimatePaymentDate(open("target"),four,today).date,estimatePaymentDate(open("target"),four,today).count],[null,4]);
  assert.equal(estimatePaymentDate(open("target",{clientId:"other"}),samples,today).date,null);
  assert.equal(estimatePaymentDate(open("target",{currency:"EUR"}),samples,today).date,null);
  assert.equal(estimatePaymentDate(open("target",{dueDate:"2027-02-26"}),samples,today).date,null);
  assert.equal(estimatePaymentDate(open("target",{outstanding:0}),samples,today).date,null);
  const even=buildSettlementSamples(history,[...payments,payment("late","2026-03-02")],"w","USD",today);
  assert.equal(estimatePaymentDate(open("target"),even,today).count,5);
  const six=buildSettlementSamples([...history,make("late")],[...payments,payment("late","2026-03-02")],"w","USD",today);
  assert.equal(estimatePaymentDate(open("target"),six,today).date,"2027-03-01");
  const positive=Array.from({length:6},(_,i)=>make("positive"+i));
  const positiveSamples=buildSettlementSamples(positive,
    positive.map((x,i)=>payment(x.id,i<3?"2026-03-02":"2026-03-03")),"w","USD",today);
  assert.equal(estimatePaymentDate(open("target"),positiveSamples,today).date,"2027-03-02");
  assert.equal(buildSettlementSamples([],[],"w","USD","2028-02-29").start,"2027-02-28");
  const recent=make("recent",{issueDate:"2026-12-01"});
  const defaultWindow=getObservedSettlements([recent],[payment("recent","2026-12-01")],today);
  assert.equal(defaultWindow.get("recent").paymentDate,"2026-12-01");
});

test("weekly allocation caps in minor units, reserves future promises, and respects holds and current evidence",async()=>{
 const history=["a","b","c","d","e"].map(id=>make(id));
 const samples=buildSettlementSamples(history,history.map(x=>payment(x.id,"2026-03-02")),"w","USD",today);
 const invoices=["partial","outside","past","reversed","held","capped","none"].map(id=>open(id));
 const q=(state,date="2027-03-08",amount="60.00",attributed="20.00")=>({state,date,amount,attributed,currency:"USD"});
 // This partial belongs to an amended version. Earlier attributed payments are
 // already reflected in outstanding and are absent from the RPC's current-version amount.
 const commitments={partial:{...q("partial"),termsVersion:2},outside:q("partial","2027-05-08","50.00","20.00"),past:q("past_date","2027-02-20"),
   reversed:q("needs_review"),held:q("active"),capped:q("active","2027-03-08","500"),none:{state:"none"}};
 const ids=[];
 const result=await projectWeeklyReceipts({invoices,commitments,samples,businessDate:today,currency:"USD",readHold:async id=>{
   ids.push(id);return id==="held"?"held":"clear";
 }});
 assert.equal(result.state,"ready");
 assert.deepEqual(Array.from(result.weeks,w=>[w.start,w.end,w.promised,w.estimated,w.total]),[
   ["2027-02-26","2027-02-28",0,0,0],["2027-03-01","2027-03-07",0,33000,33000],
   ["2027-03-08","2027-03-14",14000,0,14000],["2027-03-15","2027-03-21",0,0,0],
 ]);
 assert.equal(result.exclusions.held,1);
 assert.equal(result.exclusions.needsReview,1);
 assert.equal(result.exclusions.pastPromises,1);
 assert.equal(result.unprojected,23000);
 assert.deepEqual(ids.sort(),["capped","held","none","outside","partial","past"]);
 assert.equal(toMinorUnits("1.001","JOD"),1001);
 assert.equal(toMinorUnits("1.001","USD"),null);
 assert.equal(toMinorUnits("1.1","JPY"),null);
 assert.equal(toMinorUnits(90000000000000.01,"USD"),null);
 assert.equal(toMinorUnits("90000000000000.01","USD"),9000000000000001);
 assert.equal(projectionWeeks("2027-02-28")[1].start,"2027-03-01");
});

test("hold budget and missing reads fail the entire currency without truncated or fabricated zeroes",async()=>{
 const samples=buildSettlementSamples([],[],"w","USD",today);
 const entries=Array.from({length:51},(_,i)=>open(String(i)));
 const commitments=Object.fromEntries(entries.map(x=>[x.id,{state:"active",currency:"USD",date:today,amount:"10",attributed:"0"}]));
 let calls=0;
 const invoke=(invoices,readHold=async()=>{calls++;return "clear";},rows=commitments)=>
   projectWeeklyReceipts({invoices,commitments:rows,samples,businessDate:today,currency:"USD",readHold});
 assert.equal((await invoke(entries)).state,"unavailable");
 assert.equal(calls,0);
 assert.equal((await invoke(entries.slice(0,50))).state,"ready");
 assert.equal(calls,50);
 assert.equal((await invoke(entries.slice(0,1),async()=>"unavailable")).state,"unavailable");
 assert.equal((await invoke(entries.slice(0,1),undefined,{})).state,"unavailable");
 assert.equal((await invoke([open("0",{outstanding:null})])).state,"unavailable");
 assert.equal((await invoke([])).weeks[0].total,0);
});

test("the loader batches scoped commitment summaries and never treats an incomplete batch as empty",async()=>{
 const invoices=Array.from({length:51},(_,i)=>open("i"+i));
 invoices.push(open("foreign",{workspaceId:"foreign"}),open("euro",{currency:"EUR"}));
 const sizes=[];
 let fail=false,holds=0;
 const client={rpc:async(name,args)=>{
   assert.equal(args.p_workspace_id,"w");
   if(name==="invoice_collection_is_held"){holds++;return {data:false};}
   assert.equal(name,"read_invoice_payment_commitments");
   assert.ok(args.p_invoice_ids.every(id=>id.startsWith("i")));
   sizes.push(args.p_invoice_ids.length);
   if(fail&&args.p_invoice_ids.length===1) return {error:{message:"Unavailable"}};
   return {data:Object.fromEntries(args.p_invoice_ids.map(id=>[id,{state:"none"}]))};
 }};
 const result=await loadWeeklyPaymentProjection(client,"w","USD",today,invoices,[]);
 assert.equal(result.state,"ready");
 assert.equal(result.unprojected,510000);
 assert.deepEqual(sizes,[50,1]);
 assert.equal(holds,0);
 fail=true;
 assert.equal((await loadWeeklyPaymentProjection(client,"w","USD",today,invoices,[])).state,"unavailable");
 assert.equal(holds,0);
});

test("failed invoice history and incomplete weekly results render Unavailable while complete empty weeks render zero",async()=>{
  const history=["a","b","c","d","e"].map(id=>({
    id,workspace_id:"w",client_id:"c",currency:"USD",issue_date:"2026-02-15",
    due_date:"2026-03-02",total:100,outstanding:0,base_status:"sent"
  }));
  const reads=[];
  const client={from(table){
    reads.push(table);
    const query={range:async()=>table==="invoices_view"
      ? {data:history}
      : {data:null,error:{message:"History read failed"}}};
    for(const method of ["select","eq","is","not","in","order"]) query[method]=()=>query;
    return query;
  }};
  const estimate=await loadInvoicePaymentEstimate(client,open("target"),today);
  assert.deepEqual(reads,["invoices_view","payments_view"]);
  assert.match(renderToStaticMarkup(h(EstimatedPaymentDate,{estimate})),/>Unavailable</);

  const render=projection=>renderToStaticMarkup(h(WeeklyProjectedReceipts,{projection,currency:"USD"}));
  const empty=await loadWeeklyPaymentProjection({}, "w","USD",today,[],[]);
  const incomplete=await loadWeeklyPaymentProjection({rpc:async()=>({error:{message:"Commitments unavailable"}})},
    "w","USD",today,[open("target")],[]);
  assert.equal((render(empty).match(/>0\.00<\/td>/g)??[]).length,12);
  assert.match(render(incomplete),/>Unavailable\.</);
  assert.doesNotMatch(render(incomplete),/<table/);
});

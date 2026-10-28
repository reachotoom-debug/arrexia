const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const cases=require('./f14-payment-import-cases.cjs');
const exportsObject={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/payments/paymentImportOverpay.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{exports:exportsObject});
const validate=exportsObject.validatePaymentImportBatchOverpay;
for(const scenario of cases.filter(s=>!s.rows.some(r=>r.fault)))test(scenario.name,()=>{
  const errors=validate({
    rows:scenario.rows.map((r,i)=>({rowId:String(i),invoiceId:r.invoice==='other'?'other':'main',invoiceNumber:r.invoice==='other'?'F14-X':'F14-MAIN',amount:r.amount,status:'completed',transactionId:r.ref,isUpdate:r.ref==='A'})),
    invoices:new Map([['main',{invoiceId:'main',invoiceNumber:'F14-MAIN',total:100,outstanding:40}],['other',{invoiceId:'other',invoiceNumber:'F14-X',total:100,outstanding:100}]]),
    existingPayments:new Map([['A',{transactionId:'A',invoiceId:'main',amount:60,status:'completed'}]]),
  });
  assert.deepEqual([...errors.keys()].map(Number),scenario.failed);
  for(const message of errors.values())assert.match(message,/Payment exceeds invoice outstanding balance/);
});

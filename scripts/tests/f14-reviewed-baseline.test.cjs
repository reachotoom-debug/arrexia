const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
test('only the reviewed production body and dependency baseline are approved',()=>{
  const a=JSON.parse(fs.readFileSync('scripts/tests/fixtures/f14-approved-baseline.json','utf8'));
  assert.equal(a.bodyMd5,'d9e51800ef2a859de468f015b8afbb21');
  assert.equal(a.dependencies['relation:invoices_view'],'a9b81ae45ed359bf564c8f8d097d2615');
  const {reviewedImporterBody}=require('./f14-reviewed-baseline.cjs');
  const source=fs.readFileSync('supabase/migrations/20260826120000_rpc_import_payments_lifecycle_hardening.sql','utf8');
  const body=source.match(/AS \$\$([\s\S]*?)\$\$;/)[1];
  assert.equal(crypto.createHash('md5').update(reviewedImporterBody(body).replaceAll('\r\n','\n').trim()).digest('hex'),a.bodyMd5);
  assert.throws(()=>reviewedImporterBody(body.replace('Missing amount','Changed amount')),/unreviewed/);
});

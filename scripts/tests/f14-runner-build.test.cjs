const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const source=fs.readFileSync('supabase/migrations/20260826120000_rpc_import_payments_lifecycle_hardening.sql','utf8').replaceAll('\r\n','\n');
const body=require('./f14-reviewed-baseline.cjs').reviewedImporterBody(source.match(/AS \$\$([\s\S]*?)\n\$\$;/)[1]).replaceAll('\r\n','\n');
const captured=`CREATE OR REPLACE FUNCTION public.rpc_import_payments(p_workspace_id uuid, p_rows jsonb, p_dry_run boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$${body}\n$function$;`;

test('F14 operator bundle is self-contained, stop-on-error and records the complete migration once',()=>{
  const {buildF14Runner}=require('../db/build-f14-gated-runner.cjs');
  const {script,migration,gate}=buildF14Runner(captured);
  assert.match(script,/^\\set ON_ERROR_STOP on/m);
  assert.match(script,/^BEGIN;$/m);assert.match(script,/^COMMIT;$/m);
  assert.ok(script.includes(captured));assert.ok(script.includes(migration));assert.ok(script.includes(gate));
  assert.match(script,/INSERT INTO supabase_migrations\.schema_migrations\(version,name,statements\)/);
  assert.match(script,/ARRAY\[v_migration_sql\]::text\[\]/);
  assert.doesNotMatch(fs.readFileSync('scripts/db/f14-apply-gated.template.psql','utf8'),/ON CONFLICT|\\(?:i|ir)\s|NOTIFY pgrst/);
  assert.ok(script.indexOf('EXECUTE v_baseline_sql')<script.indexOf('EXECUTE v_migration_sql'));
  assert.ok(script.indexOf('EXECUTE v_migration_sql')<script.indexOf('INSERT INTO supabase_migrations'));
  assert.ok(script.indexOf('INSERT INTO supabase_migrations')<script.indexOf('EXECUTE v_gate_sql'));
});

test('builder rejects unexpected captured definitions instead of normalizing them',()=>{
  const {buildF14Runner}=require('../db/build-f14-gated-runner.cjs');
  assert.throws(()=>buildF14Runner(captured.replace('Missing amount','Different behavior')),/approved baseline/);
  assert.throws(()=>buildF14Runner(captured+'\nSELECT 1;'),/single captured/);
  const formerBody=source.match(/AS \$\$([\s\S]*?)\n\$\$;/)[1];
  assert.throws(()=>buildF14Runner(captured.replace(body,()=>formerBody)),/approved baseline/);
  assert.throws(()=>buildF14Runner(captured.replace('v_has_org_id boolean;','v_has_org_id  boolean;')),/approved baseline/);
});

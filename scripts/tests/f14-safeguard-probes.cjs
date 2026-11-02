const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({sql, read, q, result, assert, root}) => {
  const signature = 'public.rpc_import_payments(uuid,jsonb,boolean)';
  const migration = read('supabase/migrations/20261028120000_payment_import_rejected_row_capacity.sql');
  const catalog = read('scripts/tests/fixtures/f14-baseline-catalog.sql');
  const capture = db => JSON.parse(sql(`SELECT json_build_object('definition',pg_get_functiondef(p.oid),
    'catalog',to_jsonb(p),'owner',pg_get_userbyid(p.proowner)) FROM pg_proc p WHERE p.oid='${signature}'::regprocedure;`,db));
  sql('CREATE ROLE f14_unexpected_owner; CREATE ROLE f14_unexpected_grantee;');
  let sequence = 0;
  const clone = () => {
    const db = result.database + '_' + (++sequence);
    sql(`CREATE DATABASE ${db} TEMPLATE ${result.database};`,'postgres');
    return db;
  };
  const probe = (name, body) => {
    const test = {name}; result.cases.push(test);
    try { body(); test.passed=true; } catch(error) { test.passed=false; test.failure=error.message; }
    console.log(`${test.passed?'PASS':'FAIL'} safeguard: ${name}`);
  };
  const reject = (name, mutate, expected) => probe(name, () => {
    const db=clone(); mutate(db);
    const before=capture(db), dependencies=sql(catalog,db);
    let failure;
    try { sql('BEGIN;\n'+migration+'\nCOMMIT;',db); } catch(error) { failure=error; }
    assert.ok(failure,'Expected fail-closed preflight rejection');
    assert.match(failure.stderr.toString(),expected);
    assert.deepEqual(capture(db),before,'Preflight failure changed importer');
    assert.equal(sql(catalog,db),dependencies,'Preflight failure changed dependencies');
  });
  const original=result.importerMetadata.definition;
  reject('unexpected definition',db=>sql(original.replace('Missing amount','F14 unexpected amount'),db),/F14 baseline: importer definition mismatch/);
  probe('failure remains closed when runner continues after errors',()=>{
    const db=clone();sql(original.replace('Missing amount','F14 unexpected amount'),db);
    const before=capture(db);
    sql('\\set ON_ERROR_STOP off\n'+migration+'\nSELECT 1;',db);
    assert.deepEqual(capture(db),before);
  });
  reject('unexpected owner',db=>sql(`ALTER FUNCTION ${signature} OWNER TO f14_unexpected_owner;`,db),/F14 baseline: importer owner/);
  reject('authenticated execution grant',db=>sql(`GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;`,db),/F14 baseline: importer execution privileges/);
  reject('PUBLIC execution grant',db=>sql(`GRANT EXECUTE ON FUNCTION ${signature} TO PUBLIC;`,db),/F14 baseline: importer execution privileges/);
  reject('unexpected named grantee',db=>sql(`GRANT EXECUTE ON FUNCTION ${signature} TO f14_unexpected_grantee;`,db),/F14 baseline: importer execution privileges/);
  reject('missing service execution',db=>sql(`REVOKE EXECUTE ON FUNCTION ${signature} FROM service_role;`,db),/F14 baseline: importer execution privileges/);
  reject('unexpected security setting',db=>sql(`ALTER FUNCTION ${signature} SECURITY INVOKER;`,db),/F14 baseline: importer security/);
  reject('unexpected search path',db=>sql(`ALTER FUNCTION ${signature} SET search_path=pg_catalog,public;`,db),/F14 baseline: importer security/);
  reject('unexpected dependency',db=>sql('ALTER TABLE public.invoices ALTER COLUMN amount SET DEFAULT 1;',db),/F14 baseline: dependency mismatch: relation:invoices/);
  reject('invoker view protection cannot be removed',db=>sql('ALTER VIEW public.invoices_view RESET (security_invoker);',db),/F14 baseline: dependency mismatch: relation:invoices_view/);
  reject('managed auth owner cannot change',db=>sql('ALTER FUNCTION auth.uid() OWNER TO postgres;',db),/F14 baseline: dependency mismatch: function:auth.uid/);
  reject('unreviewed internal whitespace still fails closed',db=>sql(original.replace('v_has_org_id boolean;','v_has_org_id  boolean;'),db),/F14 baseline: importer definition mismatch/);
  reject('disabled payment trigger',db=>sql('ALTER TABLE public.payments DISABLE TRIGGER trg_enforce_payment_workspace;',db),/F14 baseline: dependency mismatch: relation:payments/);
  for(const formatting of [false,true])probe(formatting?'CRLF and outer whitespace accepted':'expected baseline passes',()=>{
    const db=clone();
    if(formatting)sql(original.replaceAll('\r\n','\n').replace('DECLARE','\n  DECLARE').replaceAll('\n','\r\n'),db);
    const before=capture(db); sql('BEGIN;\n'+migration+'\nCOMMIT;',db);
    const after=capture(db);
    assert.match(after.definition,/RAISE EXCEPTION USING MESSAGE = format/);
    assert.equal(after.catalog.oid,before.catalog.oid); assert.equal(after.owner,before.owner);
    assert.deepEqual(after.catalog.proacl,before.catalog.proacl);
    assert.equal(sql(catalog,db),sql(catalog,result.database));
  });
  probe('captured rollback preserves identity, permissions and dependencies while imports remain denied',()=>{
    const db=clone(),before=capture(db),dependencies=sql(catalog,db);
    fs.writeFileSync(path.join(root,'disposable-pre-change-definition.sql'),before.definition,{flag:'wx'});
    fs.writeFileSync(path.join(root,'disposable-pre-change-security.json'),JSON.stringify(before,null,2),{flag:'wx'});
    sql('BEGIN;\n'+migration+'\nCOMMIT;',db);
    // Existing PostgreSQL EXECUTE control, exercised ONLY in this disposable DB.
    sql(`REVOKE EXECUTE ON FUNCTION ${signature} FROM service_role;`,db);
    assert.equal(sql(`SELECT has_function_privilege('service_role','${signature}','EXECUTE');`,db),'f');
    assert.throws(()=>sql(`SET ROLE service_role; SELECT ${signature.slice(0,signature.indexOf('('))}(null,'[]'::jsonb,false);`,db),/permission denied for function/);
    const gated=capture(db);
    sql('BEGIN; SET LOCAL ROLE postgres;\n'+before.definition+';\nCOMMIT;',db);
    const restored=capture(db);
    assert.equal(restored.definition,before.definition); assert.equal(restored.catalog.oid,before.catalog.oid);
    assert.equal(restored.owner,before.owner); assert.deepEqual(restored.catalog.proacl,gated.catalog.proacl);
    assert.equal(restored.catalog.prosecdef,before.catalog.prosecdef);
    assert.deepEqual(restored.catalog.proconfig,before.catalog.proconfig);
    assert.equal(sql(catalog,db),dependencies);
    assert.equal(sql(`SELECT has_function_privilege('service_role','${signature}','EXECUTE');`,db),'f');
  });
};

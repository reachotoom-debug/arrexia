// Schema-only saved evidence + explicit reviewed prerequisites. No customer data.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {reconstructReviewedBaseline}=require('./f14-reviewed-baseline.cjs');
module.exports=function prepare({sql,data,port,schemaPath}) {
 const schema=fs.readFileSync(schemaPath,'utf8'),read=p=>fs.readFileSync(p,'utf8');
 assert.doesNotMatch(schema,/^-- Data for Name:|^COPY .*FROM stdin;|^INSERT INTO /m);
 assert.doesNotMatch(schema,/^CREATE (EXTENSION|FOREIGN TABLE|EVENT TRIGGER)/m);
 sql(schema);
 for(const name of ['20260728000000_rpc_create_invoice_with_items.sql','20260825130000_rpc_update_invoice_paid_floor_guard.sql',...require('./financial-security-migration-set.cjs')]){
  sql(read('supabase/migrations/'+name).replace(/^SELECT pg_notify\([^\n]*\);\r?$/gm,''));
 }
 const result={data,port};const json=s=>JSON.parse(sql(s));
 reconstructReviewedBaseline({sql,json,result,read});
 sql(read('supabase/migrations/20261028120000_payment_import_rejected_row_capacity.sql'));
 const dependencies=json(read('scripts/tests/fixtures/f14-baseline-catalog.sql'));
 const before=sql("select md5(pg_get_functiondef('public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure));");
 sql(read('supabase/migrations/20261103090000_workspace_reply_verification.sql'));
 assert.deepEqual(json(read('scripts/tests/fixtures/f14-baseline-catalog.sql')),dependencies);
 assert.equal(sql("select md5(pg_get_functiondef('public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure));"),before);
 const security=json(`select json_build_object('tables',(select count(*) from pg_tables where schemaname='public'),'serviceBypass',(select rolbypassrls from pg_roles where rolname='service_role'),'membershipRls',(select relrowsecurity from pg_class where oid='public.workspace_members'::regclass),'replyRls',(select bool_and(relrowsecurity) from pg_class where oid in ('public.workspace_reply_addresses'::regclass,'public.workspace_reply_requests'::regclass,'public.workspace_reply_audit'::regclass)),'functionOwner',(select pg_get_userbyid(proowner) from pg_proc where oid='public.rpc_workspace_reply(uuid,uuid,text,text,text)'::regprocedure),'definer',(select prosecdef from pg_proc where oid='public.rpc_workspace_reply(uuid,uuid,text,text,text)'::regprocedure));`);
 assert.equal(security.serviceBypass,true);assert.equal(security.membershipRls,true);assert.equal(security.replyRls,true);assert.equal(security.functionOwner,'postgres');assert.equal(security.definer,true);
 return {schemaSha256:crypto.createHash('sha256').update(schema).digest('hex'),security,dependenciesPreserved:12,importerPreserved:true};
};

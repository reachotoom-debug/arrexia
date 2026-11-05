// Offline builder for the customer-routing migration only. Never connects to DBs.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),version='20261105090000',name='workspace_customer_reply_routing';
const approvedSha='48782aad9172bbdf5fd4d0d5a536c407f0459d2e2c01862de09217591756f6d3';
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const read=p=>fs.readFileSync(path.join(root,p),'utf8').replaceAll('\r\n','\n');
const literal=(tag,s)=>{const d='$cr_'+tag+'$';if(s.includes(d))throw Error('SQL delimiter collision');return d+s+d;};
function pinned(file,sha){const s=read(file);if(hash(s)!==sha)throw Error('Unreviewed input: '+file);return s;}
function build(){
 const migration=pinned(`supabase/migrations/${version}_${name}.sql`,approvedSha);
 const prefix=migration.match(/^(?:--[^\n]*\n|\s)*BEGIN;\n/),suffix=migration.match(/\nCOMMIT;\n?$/);
 if(!prefix||!suffix)throw Error('Expected exact outer migration BEGIN/COMMIT');
 const body=migration.slice(prefix[0].length,suffix.index),source=migration.match(/AS \$function\$([\s\S]*?)\$function\$;/)?.[1];
 if(!source)throw Error('Expected exact SQL function body');
 const prerequisite=pinned('supabase/migrations/20261103090000_workspace_reply_verification.sql','80bf302e06093ace64a0810d98f780f25608c64ab48a8a7aff0ca834f04d8378');
 const contract=JSON.parse(pinned('scripts/tests/fixtures/workspace-reply-approved.json','5f4fa199a8cd0e711afecdfb59dff94e1b63f677b91c74f1faab51fdf789c202'));
 const catalog=pinned('scripts/db/workspace-reply-catalog.sql','d4fadfd8c2744b10cffff9f4c326c8feb4580f98c924efa15dc4036a6cd77c19');
 const prerequisiteChecks=pinned('scripts/db/workspace-reply-checks.sql','5bb56ab8f39fd8156e56d3b6193061c58592e34507d9820f5816f8f83ea638e3');
 // Reuse only catalog/check fragments and their approved contract, never the
 // phase-one builder/runner. The prerequisite migration is quoted data only.
 const declarations=`DECLARE
 v_version CONSTANT text:='20261103090000';v_name CONSTANT text:='workspace_reply_verification';
 v_migration CONSTANT text:=${literal('prerequisite',prerequisite)};
 v_expected CONSTANT jsonb:=${literal('contract',JSON.stringify(contract.objects))}::jsonb;
 v_catalog_sql CONSTANT text:=${literal('catalog',catalog)};
 v_new_migration CONSTANT text:=${literal('migration',migration)};
 v_source CONSTANT text:=${literal('source',source)};
 v_actual jsonb;v_state text;v_receipts bigint;v_receipt_exact boolean;v_table text;v_ledger oid;v_columns jsonb;v_version_att smallint;
 v_new_count bigint;v_new_receipts bigint;v_new_exact boolean;v_function_ok boolean;v_new_state text;`;
 const checks=`
${prerequisiteChecks}
IF v_state<>'ALREADY_APPLIED' THEN RAISE EXCEPTION 'Customer routing requires exact installed phase-one schema and receipt'; END IF;
IF session_user<>'postgres' OR (SELECT rolsuper FROM pg_roles WHERE rolname='postgres') THEN RAISE EXCEPTION 'Customer routing requires the reviewed non-superuser postgres installer'; END IF;
IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='rpc_customer_reply_address')
 OR EXISTS(SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='rpc_customer_reply_address') THEN
 RAISE EXCEPTION 'Conflicting customer reply object; stop without repair'; END IF;
SELECT count(*) INTO v_new_count FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='rpc_customer_reply_address';
SELECT coalesce(bool_and(pg_get_userbyid(p.proowner)='postgres' AND p.prokind='f' AND p.prolang=(SELECT oid FROM pg_language WHERE lanname='sql')
 AND p.pronargs=1 AND p.proargtypes='2950'::oidvector AND p.proargnames=ARRAY['p_workspace']::text[]
 AND p.proallargtypes IS NULL AND p.proargmodes IS NULL AND p.pronargdefaults=0 AND p.provariadic=0
 AND p.prorettype='jsonb'::regtype AND NOT p.proretset AND p.prosecdef AND p.provolatile='s'
 AND NOT p.proisstrict AND NOT p.proleakproof AND p.proparallel='u' AND p.procost=100 AND p.prorows=0 AND p.prosupport=0
 AND p.proconfig=ARRAY['search_path=pg_catalog, public']::text[] AND p.prosrc=v_source AND p.prosqlbody IS NULL
 AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
 AND obj_description(p.oid,'pg_proc')='Service-only active reply destination. Caller must authorize the invoice workspace. No pending addresses or verification tokens.'
 AND (SELECT jsonb_agg(jsonb_build_array(pg_get_userbyid(a.grantee),pg_get_userbyid(a.grantor),a.privilege_type,a.is_grantable) ORDER BY pg_get_userbyid(a.grantee) COLLATE "C",a.privilege_type COLLATE "C") FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a)
 = '[ ["postgres","postgres","EXECUTE",false], ["service_role","postgres","EXECUTE",false] ]'::jsonb
 AND NOT has_function_privilege('anon',p.oid,'EXECUTE') AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
 AND has_function_privilege('service_role',p.oid,'EXECUTE')),false) INTO v_function_ok
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='rpc_customer_reply_address';
SELECT count(*),coalesce(bool_and(version='${version}' AND name='${name}' AND statements=ARRAY[v_new_migration]::text[]),false)
 INTO v_new_receipts,v_new_exact FROM supabase_migrations.schema_migrations WHERE version='${version}' OR name='${name}';
IF v_new_count=0 AND v_new_receipts=0 THEN v_new_state:='READY';
ELSIF v_new_count=1 AND v_function_ok AND v_new_receipts=1 AND v_new_exact THEN v_new_state:='ALREADY_APPLIED';
ELSE RAISE EXCEPTION 'Customer routing function/security/receipt conflict or incomplete state; stop without repair'; END IF;
`;
 const required=['cr_expected_database','cr_expected_server_addr','cr_expected_server_port'].map(k=>`\\if :{?${k}}\n\\else\nDO $cr_abort$ BEGIN RAISE EXCEPTION 'Missing ${k}'; END $cr_abort$;\n\\endif`).join('\n');
 const identity=`${required}
SELECT (current_database()=:'cr_expected_database' AND inet_server_addr() IS NOT NULL AND inet_server_addr() IS NOT DISTINCT FROM :'cr_expected_server_addr'::inet AND inet_server_port()=:'cr_expected_server_port'::integer AND NOT pg_is_in_recovery()) AS cr_target_ok \\gset
\\if :cr_target_ok
\\else
DO $cr_abort$ BEGIN RAISE EXCEPTION 'Customer reply target identity mismatch'; END $cr_abort$;
\\endif
`;
 const header='\\set ON_ERROR_STOP on\n';
 const preflight=header+`-- Catalogs and relevant migration receipts only. No application invocations.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path=pg_catalog,public;
SET LOCAL statement_timeout='120s';
${identity}SELECT current_setting('transaction_read_only') AS read_only,clock_timestamp() AS checked_at;
DO $cr_preflight$ ${declarations} BEGIN ${checks} RAISE NOTICE 'CUSTOMER_REPLY_PREFLIGHT_%',v_new_state; END $cr_preflight$;
SELECT '${approvedSha}' AS approved_migration_sha256;
SELECT evtname,evtenabled,pg_get_userbyid(evtowner) AS owner,evttags FROM pg_event_trigger WHERE evtenabled<>'D' ORDER BY evtname;
SELECT pg_get_userbyid(d.defaclrole) AS owner,n.nspname,d.defaclobjtype,d.defaclacl::text FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace WHERE d.defaclrole='postgres'::regrole AND (d.defaclnamespace=0 OR n.nspname='public');
SELECT current_setting('transaction_read_only') AS final_read_only;
ROLLBACK;
`;
 const runner=header+`-- WRITE: reviewed approval required. Fresh psql -X; no outer transaction.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL search_path=pg_catalog,public;
SET LOCAL lock_timeout='10s';SET LOCAL statement_timeout='120s';
${identity}SELECT pg_advisory_xact_lock(hashtextextended('arrexia:customer-reply:${version}',0));
DO $cr_lock$ BEGIN IF current_user<>'postgres' OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('supabase_migrations.schema_migrations') AND relkind='r') THEN RAISE EXCEPTION 'Approved installer and existing ordinary ledger required'; END IF; END $cr_lock$;
LOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW EXCLUSIVE MODE;
DO $cr_install$ ${declarations} BEGIN
${checks}
IF v_new_state='ALREADY_APPLIED' THEN RAISE NOTICE 'CUSTOMER_REPLY_ALREADY_APPLIED_NO_CHANGES';RETURN;END IF;
EXECUTE ${literal('body',body)};
INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('${version}','${name}',ARRAY[v_new_migration]::text[]);
${checks}
IF v_new_state<>'ALREADY_APPLIED' THEN RAISE EXCEPTION 'Customer reply final verification failed'; END IF;
RAISE NOTICE 'CUSTOMER_REPLY_INSTALLED_AND_RECORDED';
END $cr_install$;
COMMIT;
\\echo CUSTOMER_REPLY_RUNNER_COMMITTED
`;
 return {version,name,migrationSha256:approvedSha,runner,preflight};
}
module.exports={build,approvedSha};
if(require.main===module){
 const [mode,file]=process.argv.slice(2);if(!['--preflight','--runner'].includes(mode)||!file)throw Error('Usage: --preflight|--runner <new file under worktree tmp>');
 const target=path.resolve(file);if(!target.startsWith(path.join(root,'tmp')+path.sep))throw Error('Output must remain under this worktree tmp');
 const b=build(),text=mode==='--preflight'?b.preflight:b.runner;fs.writeFileSync(target,text,{flag:'wx'});
 console.log(JSON.stringify({path:target,mode,sha256:hash(text),migrationSha256:b.migrationSha256}));
}

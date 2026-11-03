// Offline builder. No DB connections, captures, environment files or credentials.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),version='20261103090000',name='workspace_reply_verification';
const migrationPath='supabase/migrations/'+version+'_'+name+'.sql';
const approvedSha='80bf302e06093ace64a0810d98f780f25608c64ab48a8a7aff0ca834f04d8378';
const approvedContractSha='5f4fa199a8cd0e711afecdfb59dff94e1b63f677b91c74f1faab51fdf789c202';
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const read=p=>fs.readFileSync(path.join(root,p),'utf8').replaceAll('\r\n','\n');
function splitMigration(migration){
 if(sha(migration)!==approvedSha)throw Error('Unreviewed phase-one migration; stop, do not update the approval automatically');
 const prefix=migration.match(/^(?:--[^\n]*\n|\s)*BEGIN;\n/),suffix=migration.match(/\nCOMMIT;\n?$/);
 if(!prefix||!suffix)throw Error('Expected exact outer BEGIN/COMMIT');
 return {body:migration.slice(prefix[0].length,suffix.index),migration};
}
function literal(tag,value){const mark='$'+tag+'$';if(value.includes(mark))throw Error('Dollar delimiter collision');return mark+value+mark;}
function build(){
 const migration=read(migrationPath),{body}=splitMigration(migration);
 const contractText=read('scripts/tests/fixtures/workspace-reply-approved.json');
 if(sha(contractText)!==approvedContractSha)throw Error('Unreviewed phase-one schema approval; stop without accepting a capture');
 const contract=JSON.parse(contractText);
 if(contract.migrationSha256!==approvedSha)throw Error('Approved schema does not match the reviewed migration');
 const catalog=read('scripts/db/workspace-reply-catalog.sql'),checks=read('scripts/db/workspace-reply-checks.sql');
 const required=['reply_expected_database','reply_expected_server_addr','reply_expected_server_port'].map(k=>`\\if :{?${k}}\n\\else\nDO $reply_abort$ BEGIN RAISE EXCEPTION 'Missing required ${k}'; END $reply_abort$;\n\\endif`).join('\n');
 const identity=`SELECT (current_database()=:'reply_expected_database' AND inet_server_addr() IS NOT NULL AND inet_server_addr() IS NOT DISTINCT FROM :'reply_expected_server_addr'::inet AND inet_server_port()=:'reply_expected_server_port'::integer AND NOT pg_is_in_recovery()) AS reply_target_ok \\gset\n\\if :reply_target_ok\n\\else\nDO $reply_abort$ BEGIN RAISE EXCEPTION 'Reply target identity mismatch'; END $reply_abort$;\n\\endif\n`;
 const declarations=`DECLARE
 v_version CONSTANT text:='${version}';
 v_name CONSTANT text:='${name}';
 v_migration CONSTANT text:=${literal('reply_complete_migration',migration)};
 v_body CONSTANT text:=${literal('reply_body',body)};
 v_expected CONSTANT jsonb:=${literal('reply_expected',JSON.stringify(contract.objects))}::jsonb;
 v_catalog_sql CONSTANT text:=${literal('reply_catalog',catalog)};
 v_actual jsonb;v_state text;v_receipts bigint;v_receipt_exact boolean;v_table text;v_ledger oid;v_columns jsonb;v_version_att smallint;`;
 const common='\\set ON_ERROR_STOP on\n';
 const preflight=common+`-- READ ONLY: catalogs and this receipt only. No application invocations.\nBEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSET LOCAL search_path=pg_catalog,public;\n${required}\n${identity}SELECT current_setting('transaction_read_only') AS read_only,clock_timestamp() AS checked_at;\nDO $reply_preflight$\n${declarations.replace(/\n v_body CONSTANT text:=[\s\S]*?\$reply_body\$;/,'')}\nBEGIN\n${checks}\nRAISE NOTICE 'REPLY_PREFLIGHT_%',v_state;\nEND;\n$reply_preflight$;\nSELECT CASE WHEN EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='${version}' AND name='${name}') THEN 'ALREADY_APPLIED' ELSE 'READY' END AS reply_state,'${approvedSha}' AS approved_migration_sha256;\nSELECT evtname,evtenabled,pg_get_userbyid(evtowner) AS event_trigger_owner,evttags FROM pg_event_trigger WHERE evtenabled<>'D' ORDER BY evtname;\nSELECT pg_get_userbyid(d.defaclrole) AS default_acl_owner,n.nspname AS schema_name,d.defaclobjtype,d.defaclacl::text FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace WHERE d.defaclrole='postgres'::regrole AND (d.defaclnamespace=0 OR n.nspname='public');\nSELECT current_setting('transaction_read_only') AS final_read_only;\nROLLBACK;\n`;
 const runner=common+`-- PRODUCTION WRITE only after explicit operator approval. Fresh psql -X.\nBEGIN ISOLATION LEVEL READ COMMITTED;\nSET LOCAL lock_timeout='10s';\nSET LOCAL statement_timeout='120s';\nSET LOCAL search_path=pg_catalog,public;\n${required}\n${identity}SELECT pg_advisory_xact_lock(hashtextextended('arrexia:workspace-reply:${version}',0));\nDO $reply_ledger_lock$ BEGIN\nIF current_user<>'postgres' OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('supabase_migrations.schema_migrations') AND relkind='r') THEN RAISE EXCEPTION 'Reply runner: approved installer/ordinary ledger required'; END IF;\nEND $reply_ledger_lock$;\nLOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW EXCLUSIVE MODE;\nDO $reply_install$\n${declarations}\nBEGIN\n${checks}\nIF v_state='ALREADY_APPLIED' THEN RAISE NOTICE 'REPLY_ALREADY_APPLIED_NO_CHANGES';RETURN;END IF;\nEXECUTE v_body;\nEXECUTE v_catalog_sql INTO v_actual;\nIF v_actual IS DISTINCT FROM v_expected THEN RAISE EXCEPTION 'Reply runner: installed schema/security differs from approval'; END IF;\nINSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES(v_version,v_name,ARRAY[v_migration]::text[]);\n${checks}\nIF v_state<>'ALREADY_APPLIED' THEN RAISE EXCEPTION 'Reply runner: final receipt/schema verification failed'; END IF;\nRAISE NOTICE 'REPLY_INSTALLED_AND_RECORDED';\nEND;\n$reply_install$;\nCOMMIT;\n\\echo REPLY_RUNNER_COMMITTED\n`;
 return {version,name,migrationSha256:approvedSha,contractSha256:approvedContractSha,runner,preflight};
}
module.exports={build,splitMigration,approvedSha};
if(require.main===module){
 const [mode,output]=process.argv.slice(2);if(!['--runner','--preflight'].includes(mode)||!output)throw Error('Usage: node scripts/db/build-workspace-reply-runner.cjs --runner|--preflight <new-file-under-tmp>');
 const target=path.resolve(output),allowed=path.join(root,'tmp')+path.sep;
 if(!target.startsWith(allowed))throw Error('Generated files must remain in this worktree tmp directory');
 const result=build(),text=mode==='--runner'?result.runner:result.preflight;
 fs.writeFileSync(target,text,{flag:'wx'});console.log(JSON.stringify({path:target,sha256:sha(text),migrationSha256:result.migrationSha256,mode}));
}

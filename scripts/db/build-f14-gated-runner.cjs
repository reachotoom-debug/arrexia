// Offline artifact builder only. Never connects, invokes SQL or reads .env.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8').replaceAll('\r\n','\n');
const md5=s=>crypto.createHash('md5').update(s).digest('hex');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
function buildF14Runner(captured){
  captured=captured.replaceAll('\r\n','\n').trim();
  const match=captured.match(/^([\s\S]*?)AS \$function\$([\s\S]*?)\$function\$;?$/);
  if(!match)throw Error('Expected one single captured pg_get_functiondef statement');
  const expected="CREATE OR REPLACE FUNCTION public.rpc_import_payments(p_workspace_id uuid, p_rows jsonb, p_dry_run boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'";
  const approved=JSON.parse(read('scripts/tests/fixtures/f14-approved-baseline.json'));
  // One specifically reconciled saved-catalog body, not the former synthetic
  // formatting or arbitrary captures. Body normalization remains CRLF/outer only.
  if(match[1].trim().replace(/\s+/g,' ')!==expected || md5(match[2].trim())!==approved.bodyMd5)
    throw Error('Captured definition is not the approved baseline; do not substitute or normalize an unexpected capture');
  if(!captured.endsWith(';'))captured+=';';
  const gateBody="BEGIN\n  RAISE EXCEPTION 'Payment imports are suspended for F14 maintenance' USING ERRCODE='55000';\nEND;";
  const gate=match[1]+'AS $function$\n'+gateBody+'\n$function$;';
  const migration=read('supabase/migrations/20261028120000_payment_import_rejected_row_capacity.sql');
  const corrected=migration.match(/CREATE OR REPLACE FUNCTION public\.rpc_import_payments\([\s\S]*?\nEND;\n\$\$;/)[0];
  const correctedBody=corrected.split('AS $$')[1].replace(/\n\$\$;$/,'').trim();
  const literal=(tag,text)=>{const delimiter='$'+tag+'$';if(text.includes(delimiter))throw Error('Unexpected dollar-quote delimiter collision');return delimiter+text+delimiter;};
  const declarations=[
    "  v_version CONSTANT text := '20261028120000';",
    "  v_name CONSTANT text := 'payment_import_rejected_row_capacity';",
    '  v_baseline_sql CONSTANT text := '+literal('f14_captured',captured)+';',
    '  v_migration_sql CONSTANT text := '+literal('f14_complete_file',migration)+';',
    '  v_gate_sql CONSTANT text := '+literal('f14_gate_statement',gate)+';',
    "  v_gate_md5 CONSTANT text := '"+md5(gateBody)+"';",
    "  v_corrected_md5 CONSTANT text := '"+md5(correctedBody)+"';",
    '  v_expected_acl CONSTANT jsonb := '+literal('f14_acl',JSON.stringify(approved.acl))+'::jsonb;',
    '  v_expected_metadata CONSTANT jsonb := '+literal('f14_metadata',JSON.stringify(approved.metadata))+'::jsonb;',
    '  v_dependencies_sql CONSTANT text := '+literal('f14_catalog',read('scripts/tests/fixtures/f14-baseline-catalog.sql'))+';',
  ].join('\n');
  const template=read('scripts/db/f14-apply-gated.template.psql');
  if(template.split('/*__F14_DECLARATIONS__*/').length!==2)throw Error('Unexpected runner template');
  const script=template.replace('/*__F14_DECLARATIONS__*/',()=>declarations);
  return {script,migration,gate,manifest:{version:'20261028120000',name:'payment_import_rejected_row_capacity',
    capturedSha256:sha(captured),migrationLfSha256:sha(migration),runnerSha256:sha(script),
    statementsConvention:'one LF-normalized complete migration file in a one-element text[]; operational baseline/gate excluded'}};
}
module.exports={buildF14Runner};
if(require.main===module){
  if(process.argv.length!==4)throw Error('Usage: node scripts/db/build-f14-gated-runner.cjs <reviewed-captured-before.sql> <new-output.psql>');
  const input=fs.realpathSync(process.argv[2]),output=path.resolve(process.argv[3]);
  if(fs.existsSync(output)||fs.existsSync(output+'.manifest.json'))throw Error('Output already exists; preserve it');
  const built=buildF14Runner(fs.readFileSync(input,'utf8'));
  fs.writeFileSync(output,built.script,{flag:'wx'});
  fs.writeFileSync(output+'.manifest.json',JSON.stringify(built.manifest,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({output,...built.manifest}));
}

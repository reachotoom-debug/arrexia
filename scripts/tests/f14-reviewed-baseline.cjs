// TEST ONLY: exact October 29 / November 2 saved-catalog reconstruction.
// No production endpoint, credentials or captured customer data are accepted.
const fs=require('node:fs');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const md5=s=>crypto.createHash('md5').update(s).digest('hex');
function reviewedImporterBody(body){
  const normalized=body.replaceAll('\r\n','\n');
  assert.equal(md5(normalized.trim()),'82be76bb46c533c4505d774ac8d4e649','unreviewed source importer');
  const lines=normalized.split('\n');
  // Exact line-edge differences reconciled against the saved definition;
  // no string/comment/token normalization, and no alternative hash allowlist.
  for(const [line,spaces] of [[6,2],[30,2],[36,2],[63,2],[65,2],[78,2],
    [86,2],[93,2],[101,2],[119,2],[133,2],[141,4],[147,6],[159,8],
    [198,10],[224,14],[233,14],[239,16],[255,18],[393,20],[588,20],
    [601,6],[608,4],[625,4],[629,2]]){
    assert.equal(lines[line-1],'');lines[line-1]=' '.repeat(spaces);
  }
  for(const line of [82,83,89,90])lines[line-1]+=' ';
  const reviewed=lines.join('\n');
  assert.equal(md5(reviewed.trim()),'d9e51800ef2a859de468f015b8afbb21');
  return reviewed.replaceAll('\n','\r\n');
}
// psql on Windows normalizes CRLF on input. Encode only captured function
// bodies as E literals, preserving every body byte through that transport.
function preserveCapturedBodies(text){
  return text.replace(/AS \$function\$([\s\S]*?)\$function\$/g,(_,body)=>
    "AS E'"+body.replaceAll('\\','\\\\').replaceAll("'","''")
      .replaceAll('\r','\\r').replaceAll('\n','\\n')+"'");
}
function reconstructReviewedBaseline({sql,json,result,read}){
  const identity=json("SELECT json_build_object('directory',current_setting('data_directory'),'address',inet_server_addr(),'port',inet_server_port());");
  assert.equal(fs.realpathSync(identity.directory),fs.realpathSync(result.data));
  assert.equal(identity.address,'127.0.0.1');assert.equal(identity.port,result.port);
  const definition=s=>json(`SELECT json_build_object('definition',pg_get_functiondef('${s}'::regprocedure));`).definition;
  const install=(def,body)=>sql(preserveCapturedBodies(def.replace(/AS \$function\$[\s\S]*?\$function\$/,
    ()=> 'AS $function$'+body+'$function$')));
  const signature='public.rpc_import_payments(uuid,jsonb,boolean)';
  const importer=definition(signature);
  install(importer,reviewedImporterBody(importer.match(/AS \$function\$([\s\S]*?)\$function\$/)[1]));
  const functions=json(`SELECT json_build_object('names',coalesce(json_agg(DISTINCT t.tgfoid::regprocedure::text),'[]'))
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    WHERE c.relnamespace='public'::regnamespace AND NOT t.tgisinternal
      AND c.relname IN ('clients','invoices','invoice_items','payments','settings')
      AND t.tgname<>'invoice_direct_status_transition';`).names;
  for(const name of [...functions,'public.workspace_business_date(text,timestamp with time zone)']){
    const def=definition(name),body=def.match(/AS \$function\$([\s\S]*?)\$function\$/)[1];
    install(def,body.replaceAll('\r\n','\n').replaceAll('\n','\r\n'));
  }
  sql(`CREATE ROLE supabase_auth_admin NOLOGIN; CREATE ROLE dashboard_user NOLOGIN;
    GRANT USAGE ON SCHEMA auth TO supabase_auth_admin;
    ALTER FUNCTION auth.uid() OWNER TO supabase_auth_admin;
    ALTER FUNCTION auth.role() OWNER TO supabase_auth_admin;
    SET ROLE supabase_auth_admin;
    GRANT EXECUTE ON FUNCTION auth.uid(),auth.role() TO PUBLIC,dashboard_user;
    RESET ROLE;
    ALTER VIEW public.invoices_view SET (security_invoker=true);`);
  const approved=JSON.parse(read('scripts/tests/fixtures/f14-approved-baseline.json'));
  const actual=json(read('scripts/tests/fixtures/f14-baseline-catalog.sql'));
  assert.deepEqual(actual,approved.dependencies,'reviewed captured dependency fingerprints');
  assert.equal(sql(`SELECT md5(btrim(replace(prosrc,E'\\r\\n',E'\\n'),E' \\t\\r\\n')) FROM pg_proc WHERE oid='${signature}'::regprocedure;`),approved.bodyMd5);
  result.reviewedBaseline={dependencies:actual,importerBodyMd5:approved.bodyMd5,identityVerified:true,
    scope:'Exact reviewed definitions; auth managed owner/ACL and invoker view preserved. No full hosted-platform replica.'};
}
module.exports={reviewedImporterBody,preserveCapturedBodies,reconstructReviewedBaseline};

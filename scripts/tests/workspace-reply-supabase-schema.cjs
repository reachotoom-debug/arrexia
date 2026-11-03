// Exact reviewed public-schema reconstruction inside a separately verified NEW
// Supabase container. Keep its genuine Auth schema and managed login roles.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {reviewedImporterBody}=require('./f14-reviewed-baseline.cjs');
module.exports=function align({sql,adminSql}){
 const json=s=>JSON.parse(sql(s));
 const def=name=>json(`select json_build_object('definition',pg_get_functiondef('${name}'::regprocedure));`).definition;
 const install=(definition,body)=>sql(definition.replace(/AS \$function\$[\s\S]*?\$function\$/,()=> 'AS $function$'+body+'$function$'));
 const importer=def('public.rpc_import_payments(uuid,jsonb,boolean)');install(importer,reviewedImporterBody(importer.match(/AS \$function\$([\s\S]*?)\$function\$/)[1]));
 const functions=json(`SELECT json_build_object('names',coalesce(json_agg(DISTINCT t.tgfoid::regprocedure::text),'[]')) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relnamespace='public'::regnamespace AND NOT t.tgisinternal AND c.relname IN ('clients','invoices','invoice_items','payments','settings') AND t.tgname<>'invoice_direct_status_transition';`).names;
 for(const name of [...functions,'public.workspace_business_date(text,timestamp with time zone)']){const definition=def(name),body=definition.match(/AS \$function\$([\s\S]*?)\$function\$/)[1];install(definition,body.replaceAll('\r\n','\n').replaceAll('\n','\r\n'));}
 adminSql(`DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='dashboard_user') THEN CREATE ROLE dashboard_user NOLOGIN;END IF;END$$;GRANT USAGE ON SCHEMA auth TO supabase_auth_admin;ALTER FUNCTION auth.uid() OWNER TO supabase_auth_admin;ALTER FUNCTION auth.role() OWNER TO supabase_auth_admin;SET ROLE supabase_auth_admin;GRANT EXECUTE ON FUNCTION auth.uid(),auth.role() TO PUBLIC,dashboard_user;RESET ROLE;`);
 sql('ALTER VIEW public.invoices_view SET(security_invoker=true);');
 const approved=JSON.parse(fs.readFileSync('scripts/tests/fixtures/f14-approved-baseline.json','utf8'));
 assert.deepEqual(json(fs.readFileSync('scripts/tests/fixtures/f14-baseline-catalog.sql','utf8')),approved.dependencies,'exact reviewed dependency fingerprints');
 assert.equal(sql("SELECT md5(btrim(replace(prosrc,E'\\r\\n',E'\\n'),E' \\t\\r\\n')) FROM pg_proc WHERE oid='public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure;"),approved.bodyMd5);
 return {dependencyFingerprintsMatched:12,realAuthUsers:true};
};

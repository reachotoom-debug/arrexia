-- Explicit importer dependencies: PL/pgSQL does not record body table references
-- in pg_depend. OIDs and data are deliberately excluded from these fingerprints.
WITH relations AS (
  SELECT c.* FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname IN
    ('payments','invoices','invoice_items','clients','workspaces','settings',
     'workspace_members','invoices_view','payments_view')
), objects AS (
  SELECT 'relation:'||c.relname AS key, jsonb_build_object(
    'kind',c.relkind,'owner',pg_get_userbyid(c.relowner),
    'rls',c.relrowsecurity,'forceRls',c.relforcerowsecurity,'options',c.reloptions,
    'columns',(SELECT jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),
      a.attnotnull,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
      WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
    'constraints',(SELECT jsonb_agg(jsonb_build_array(x.conname,pg_get_constraintdef(x.oid),x.convalidated)
      ORDER BY x.conname) FROM pg_constraint x WHERE x.conrelid=c.oid),
    'indexes',(SELECT jsonb_agg(jsonb_build_array(x.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,i.indisready)
      ORDER BY x.relname) FROM pg_index i JOIN pg_class x ON x.oid=i.indexrelid WHERE i.indrelid=c.oid),
    'triggers',(SELECT jsonb_agg(jsonb_build_array(t.tgname,t.tgenabled,pg_get_triggerdef(t.oid),
      pg_get_functiondef(t.tgfoid)) ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal),
    'policies',(SELECT jsonb_agg(jsonb_build_array(p.polname,p.polcmd,p.polpermissive,
      (SELECT jsonb_agg(CASE WHEN r=0 THEN 'PUBLIC' ELSE pg_get_userbyid(r) END ORDER BY r)
       FROM unnest(p.polroles) r),pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid))
      ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid),
    'view',CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid,false) ELSE NULL END
  ) AS value FROM relations c
  UNION ALL
  SELECT 'function:'||p.oid::regprocedure::text,jsonb_build_object(
    'definition',pg_get_functiondef(p.oid),'owner',pg_get_userbyid(p.proowner))
  FROM pg_proc p WHERE p.oid IN (to_regprocedure('auth.uid()'),to_regprocedure('auth.role()'),
    to_regprocedure('public.workspace_business_date(text,timestamp with time zone)'))
)
SELECT jsonb_object_agg(key,md5(replace(value::text,E'\r\n',E'\n')) ORDER BY key) FROM objects;

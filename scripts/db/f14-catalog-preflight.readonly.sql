-- OPERATOR REVIEW ONLY: not executed by Codex. No credentials or application calls.
-- Run the ENTIRE file on the independently verified production target, once
-- separately authorized. Use a client that stops on SQL errors. Save privately:
-- schema definitions can themselves contain sensitive literals on a drifted DB.
-- Catalog-only: no payment/customer rows, migration ledger rows, query text,
-- application functions, DDL, grants, jobs or session termination are requested.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public; -- transaction-local, reset by ROLLBACK

SELECT current_database() AS database_name, current_user AS inspection_role,
       session_user AS login_role, clock_timestamp() AS captured_at,
       inet_server_addr() AS server_address, inet_server_port() AS server_port,
       version() AS server_version, pg_is_in_recovery() AS is_replica,
       current_setting('transaction_read_only') AS read_only,
       current_setting('transaction_isolation') AS isolation;

-- Every canonical-name overload, including unexpected signatures/kinds.
SELECT p.oid, n.nspname, p.proname, p.oid::regprocedure AS signature,
       pg_get_userbyid(p.proowner) AS owner, l.lanname AS language,
       p.prokind, p.prorettype::regtype AS return_type, p.proretset,
       p.proargnames, p.proargmodes, pg_get_expr(p.proargdefaults,0) AS defaults,
       p.prosecdef, p.proconfig, p.provolatile, p.proparallel, p.proisstrict,
       p.proleakproof, p.procost, p.prorows, p.proacl,
       md5(btrim(replace(p.prosrc,E'\r\n',E'\n'),E' \t\r\n')) AS normalized_body_md5,
       CASE WHEN p.prokind IN ('f','p') THEN pg_get_functiondef(p.oid) END AS actual_definition
FROM pg_catalog.pg_catalog.pg_proc p
JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=p.pronamespace
JOIN pg_catalog.pg_catalog.pg_language l ON l.oid=p.prolang
WHERE n.nspname='public' AND p.proname='rpc_import_payments'
ORDER BY p.oid::regprocedure::text;

-- Raw ACL plus expansion: PUBLIC/default grants, grantors and grant options.
SELECT p.oid::regprocedure AS signature,
       CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END AS grantee,
       pg_get_userbyid(a.grantor) AS grantor, a.privilege_type, a.is_grantable
FROM pg_catalog.pg_catalog.pg_proc p JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=p.pronamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
WHERE n.nspname='public' AND p.proname='rpc_import_payments'
ORDER BY p.oid::regprocedure::text,grantee,grantor;

-- ALL roles, not just API roles: inheritance/owner/superuser access matters.
SELECT p.oid::regprocedure AS signature, r.rolname, r.rolcanlogin, r.rolinherit,
       r.rolsuper, r.rolbypassrls, r.rolcreaterole,
       has_function_privilege(r.oid,p.oid,'EXECUTE') AS effective_execute,
       pg_has_role(r.oid,p.proowner,'USAGE') AS inherits_owner,
       pg_has_role(r.oid,p.proowner,'MEMBER') AS owner_membership
FROM pg_catalog.pg_catalog.pg_proc p JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=p.pronamespace
CROSS JOIN pg_catalog.pg_catalog.pg_roles r
WHERE n.nspname='public' AND p.proname='rpc_import_payments'
ORDER BY p.oid::regprocedure::text,r.rolname;

SELECT member_role.rolname AS member, parent_role.rolname AS granted_role,
       pg_get_userbyid(m.grantor) AS grantor, m.admin_option,
       m.inherit_option, m.set_option
FROM pg_catalog.pg_catalog.pg_auth_members m
JOIN pg_catalog.pg_catalog.pg_roles member_role ON member_role.oid=m.member
JOIN pg_catalog.pg_catalog.pg_roles parent_role ON parent_role.oid=m.roleid
ORDER BY member,parent_role.rolname;

SELECT n.nspname,pg_get_userbyid(n.nspowner) AS owner,n.nspacl,r.rolname,
       has_schema_privilege(r.oid,n.oid,'USAGE') AS schema_usage,
       has_schema_privilege(r.oid,n.oid,'CREATE') AS schema_create
FROM pg_catalog.pg_catalog.pg_namespace n CROSS JOIN pg_catalog.pg_catalog.pg_roles r
WHERE n.nspname IN ('public','auth') AND r.rolname IN ('anon','authenticated','service_role')
ORDER BY n.nspname,r.rolname;

-- Static candidate discovery only. No candidate routine is invoked and arbitrary
-- wrapper bodies are not printed. Review definitions privately if necessary.
SELECT p.oid::regprocedure AS candidate, n.nspname, p.proname,
       pg_get_userbyid(p.proowner) AS owner, p.prosecdef, p.proconfig, p.proacl,
       (p.prosrc ~* '\mrpc_import_payments\M') AS textual_canonical_reference,
       md5(p.prosrc) AS source_md5,
       has_function_privilege('service_role',p.oid,'EXECUTE') AS service_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute
FROM pg_catalog.pg_catalog.pg_proc p JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND p.prokind IN ('f','p')
  AND p.proname<>'rpc_import_payments'
  AND (p.prosrc ~* '\mrpc_import_payments\M'
       OR p.proname ILIKE '%import%payment%' OR p.proname ILIKE '%payment%import%')
ORDER BY p.oid::regprocedure::text;

-- Incoming and outgoing recorded dependencies; PL/pgSQL/dynamic SQL is incomplete.
WITH importers AS (
  SELECT p.oid FROM pg_catalog.pg_catalog.pg_proc p JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='rpc_import_payments'
)
SELECT d.deptype, pg_describe_object(d.classid,d.objid,d.objsubid) AS dependent,
       pg_describe_object(d.refclassid,d.refobjid,d.refobjsubid) AS referenced
FROM pg_catalog.pg_catalog.pg_depend d
WHERE (d.classid='pg_catalog.pg_proc'::regclass AND d.objid IN (SELECT oid FROM importers))
   OR (d.refclassid='pg_catalog.pg_proc'::regclass AND d.refobjid IN (SELECT oid FROM importers))
ORDER BY dependent,referenced;

-- Explicit table/view dependencies used by the approved fingerprint inventory.
SELECT c.oid,n.nspname,c.relname,c.relkind,pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity,c.relforcerowsecurity,c.reloptions,c.relacl,
       CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid,false) END AS view_definition
FROM pg_catalog.pg_catalog.pg_class c JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('payments','invoices','invoice_items','clients',
  'workspaces','settings','workspace_members','invoices_view','payments_view')
ORDER BY c.relname;

SELECT c.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod) AS type,
       a.attnotnull,a.attgenerated,a.attacl,pg_get_expr(d.adbin,d.adrelid) AS default_or_generated
FROM pg_catalog.pg_catalog.pg_class c JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=c.relnamespace
JOIN pg_catalog.pg_catalog.pg_attribute a ON a.attrelid=c.oid
LEFT JOIN pg_catalog.pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
WHERE n.nspname='public' AND c.relname IN ('payments','invoices','invoice_items','clients',
  'workspaces','settings','workspace_members','invoices_view','payments_view')
  AND a.attnum>0 AND NOT a.attisdropped
ORDER BY c.relname,a.attnum;

SELECT c.relname,x.conname,x.convalidated,pg_get_constraintdef(x.oid) AS definition
FROM pg_catalog.pg_catalog.pg_constraint x JOIN pg_catalog.pg_catalog.pg_class c ON c.oid=x.conrelid
JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('payments','invoices','invoice_items','clients',
  'workspaces','settings','workspace_members') ORDER BY c.relname,x.conname;

SELECT c.relname,i.indexrelid::regclass AS index_name,i.indisvalid,i.indisready,
       pg_get_indexdef(i.indexrelid) AS definition
FROM pg_catalog.pg_catalog.pg_index i JOIN pg_catalog.pg_catalog.pg_class c ON c.oid=i.indrelid
JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('payments','invoices','invoice_items','clients',
  'workspaces','settings','workspace_members') ORDER BY c.relname,i.indexrelid::regclass::text;

SELECT c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) AS definition,
       p.oid::regprocedure AS trigger_function,pg_get_userbyid(p.proowner) AS function_owner,
       p.prosecdef,p.proconfig,p.proacl,pg_get_functiondef(p.oid) AS function_definition
FROM pg_catalog.pg_catalog.pg_trigger t JOIN pg_catalog.pg_catalog.pg_class c ON c.oid=t.tgrelid
JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=c.relnamespace
JOIN pg_catalog.pg_catalog.pg_proc p ON p.oid=t.tgfoid
WHERE NOT t.tgisinternal AND n.nspname='public'
  AND c.relname IN ('payments','invoices','invoice_items','clients','workspaces','settings','workspace_members')
ORDER BY c.relname,t.tgname;

SELECT c.relname,p.polname,p.polcmd,p.polpermissive,
       ARRAY(SELECT CASE WHEN r=0 THEN 'PUBLIC' ELSE pg_get_userbyid(r) END FROM unnest(p.polroles) r) AS roles,
       pg_get_expr(p.polqual,p.polrelid) AS using_expression,
       pg_get_expr(p.polwithcheck,p.polrelid) AS check_expression
FROM pg_catalog.pg_catalog.pg_policy p JOIN pg_catalog.pg_catalog.pg_class c ON c.oid=p.polrelid
JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('payments','invoices','invoice_items','clients',
  'workspaces','settings','workspace_members') ORDER BY c.relname,p.polname;

SELECT c.relname,r.rolname,has_table_privilege(r.oid,c.oid,'INSERT') AS table_insert,
       has_table_privilege(r.oid,c.oid,'UPDATE') AS table_update,
       has_table_privilege(r.oid,c.oid,'DELETE') AS table_delete,
       has_any_column_privilege(r.oid,c.oid,'INSERT') AS column_insert,
       has_any_column_privilege(r.oid,c.oid,'UPDATE') AS column_update
FROM pg_catalog.pg_catalog.pg_class c JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=c.relnamespace
CROSS JOIN pg_catalog.pg_catalog.pg_roles r
WHERE n.nspname='public' AND c.relname IN ('payments','invoices','invoice_items','invoices_view','payments_view')
  AND r.rolname IN ('anon','authenticated','service_role') ORDER BY c.relname,r.rolname;

SELECT p.oid::regprocedure AS helper,pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef,p.proconfig,p.proacl,pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_catalog.pg_proc p WHERE p.oid IN (to_regprocedure('auth.uid()'),to_regprocedure('auth.role()'),
  to_regprocedure('public.workspace_business_date(text,timestamp with time zone)'));

-- DDL hooks can affect future operational CREATE OR REPLACE; inspect, never fire.
SELECT e.evtname,e.evtevent,e.evtenabled,e.evttags,e.evtfoid::regprocedure AS function,
       pg_get_userbyid(e.evtowner) AS owner FROM pg_catalog.pg_catalog.pg_event_trigger e ORDER BY e.evtname;
SELECT extname,extversion FROM pg_catalog.pg_catalog.pg_extension ORDER BY extname;

-- Capability only: no query text, backend activity rows or personal records.
SELECT current_user AS observer,r.rolsuper,
       pg_has_role(current_user,'pg_read_all_stats','USAGE') AS inherits_read_all_stats,
       current_setting('track_activities') AS track_activities,
       current_setting('max_prepared_transactions') AS prepared_transaction_slots,
       has_table_privilege(current_user,'pg_catalog.pg_stat_activity','SELECT') AS can_select_activity_view,
       (r.rolsuper OR pg_has_role(current_user,'pg_read_all_stats','USAGE')) AS full_activity_visibility_prerequisite
FROM pg_catalog.pg_catalog.pg_roles r WHERE r.rolname=current_user;

-- Report ledger existence/columns only. Do NOT read ledger rows in this file.
SELECT n.nspname,c.relname,a.attname,format_type(a.atttypid,a.atttypmod) AS type
FROM pg_catalog.pg_catalog.pg_class c JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=c.relnamespace
JOIN pg_catalog.pg_catalog.pg_attribute a ON a.attrelid=c.oid
WHERE n.nspname='supabase_migrations' AND c.relname='schema_migrations'
  AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum;

-- Exact approved fingerprint algorithm (compare locally with the approved manifest).
-- F14 runner ledger contract: report, do not create/repair or modify permissions.
SELECT c.relkind,c.relrowsecurity,c.relforcerowsecurity,pg_get_userbyid(c.relowner) AS owner,
       has_table_privilege(current_user,c.oid,'SELECT') AS observer_can_read,
       has_table_privilege(current_user,c.oid,'INSERT') AS observer_can_insert
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='supabase_migrations' AND c.relname='schema_migrations';
SELECT x.conname,x.contype,x.condeferrable,x.convalidated,pg_get_constraintdef(x.oid) AS definition,
       i.indisvalid,i.indisready
FROM pg_catalog.pg_constraint x JOIN pg_catalog.pg_class c ON c.oid=x.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
LEFT JOIN pg_catalog.pg_index i ON i.indexrelid=x.conindid
WHERE n.nspname='supabase_migrations' AND c.relname='schema_migrations' ORDER BY x.conname;
SELECT t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) AS definition
FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE NOT t.tgisinternal AND n.nspname='supabase_migrations' AND c.relname='schema_migrations';

-- Exact approved financial-dependency fingerprint algorithm.
-- Explicit importer dependencies: PL/pgSQL does not record body table references
-- in pg_depend. OIDs and data are deliberately excluded from these fingerprints.
WITH relations AS (
  SELECT c.* FROM pg_catalog.pg_catalog.pg_class c
  JOIN pg_catalog.pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname IN
    ('payments','invoices','invoice_items','clients','workspaces','settings',
     'workspace_members','invoices_view','payments_view')
), objects AS (
  SELECT 'relation:'||c.relname AS key, jsonb_build_object(
    'kind',c.relkind,'owner',pg_get_userbyid(c.relowner),
    'rls',c.relrowsecurity,'forceRls',c.relforcerowsecurity,'options',c.reloptions,
    'columns',(SELECT jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),
      a.attnotnull,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
      FROM pg_catalog.pg_attribute a LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
      WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
    'constraints',(SELECT jsonb_agg(jsonb_build_array(x.conname,pg_get_constraintdef(x.oid),x.convalidated)
      ORDER BY x.conname) FROM pg_catalog.pg_constraint x WHERE x.conrelid=c.oid),
    'indexes',(SELECT jsonb_agg(jsonb_build_array(x.relname,pg_get_indexdef(i.indexrelid),i.indisvalid,i.indisready)
      ORDER BY x.relname) FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class x ON x.oid=i.indexrelid WHERE i.indrelid=c.oid),
    'triggers',(SELECT jsonb_agg(jsonb_build_array(t.tgname,t.tgenabled,pg_get_triggerdef(t.oid),
      pg_get_functiondef(t.tgfoid)) ORDER BY t.tgname) FROM pg_catalog.pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal),
    'policies',(SELECT jsonb_agg(jsonb_build_array(p.polname,p.polcmd,p.polpermissive,
      (SELECT jsonb_agg(CASE WHEN r=0 THEN 'PUBLIC' ELSE pg_get_userbyid(r) END ORDER BY r)
       FROM unnest(p.polroles) r),pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid))
      ORDER BY p.polname) FROM pg_catalog.pg_policy p WHERE p.polrelid=c.oid),
    'view',CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid,false) ELSE NULL END
  ) AS value FROM relations c
  UNION ALL
  SELECT 'function:'||p.oid::regprocedure::text,jsonb_build_object(
    'definition',pg_get_functiondef(p.oid),'owner',pg_get_userbyid(p.proowner))
  FROM pg_catalog.pg_proc p WHERE p.oid IN (to_regprocedure('auth.uid()'),to_regprocedure('auth.role()'),
    to_regprocedure('public.workspace_business_date(text,timestamp with time zone)'))
)
SELECT jsonb_object_agg(key,md5(replace(value::text,E'\r\n',E'\n')) ORDER BY key) FROM objects;

ROLLBACK;

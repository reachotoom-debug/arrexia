-- Operator review only. Keep output private: routine definitions may be sensitive.
-- No application calls or customer records. Execute the ENTIRE file with a
-- stop-on-error client only after separately confirming the production target.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public;

SELECT current_database() AS database_name, current_user AS inspection_role,
       clock_timestamp() AS captured_at,
       current_setting('transaction_read_only') AS read_only;

WITH expected(version, name) AS (
  VALUES
    ('20261015010000', 'claim_reminder_delivery'),
    ('20261015120000', 'invoice_import_stored_totals_consistency'),
    ('20261015140000', 'payment_update_generated_net_guard'),
    ('20261015150000', 'workspace_policy_fences'),
    ('20261015151000', 'payment_write_boundary'),
    ('20261015152000', 'remove_api_destructive_privileges'),
    ('20261015153000', 'users_organizations_write_boundary'),
    ('20261015154000', 'invoice_write_boundary'),
    ('20261028120000', 'payment_import_rejected_row_capacity')
)
SELECT e.version AS expected_version, e.name AS expected_name,
       m.version AS recorded_version, m.name AS recorded_name,
       cardinality(m.statements) AS statement_elements,
       CASE WHEN m.version IS NULL THEN
         CASE WHEN e.version = '20261028120000'
           THEN 'EXPECTED ABSENT' ELSE 'MISSING - STOP' END
       WHEN m.version = e.version AND m.name = e.name THEN
         CASE WHEN e.version = '20261028120000'
           THEN 'ALREADY RECORDED - STOP' ELSE 'MATCH' END
       ELSE 'CONFLICT - STOP' END AS assessment
FROM expected e
LEFT JOIN supabase_migrations.schema_migrations m
  ON m.version = e.version OR m.name = e.name
ORDER BY e.version, m.version;

-- Text matches are candidates, including references in comments or strings.
-- Recorded dependencies supplement text discovery and include transitive callers.
-- Neither method proves absence of dynamically constructed/external callers;
-- PL/pgSQL references are not comprehensively recorded in pg_depend. Indirect
-- text-only wrappers and direct table-writing paths can remain undiscovered.
WITH RECURSIVE targets(signature) AS (
  VALUES
    ('public.import_execute_payments(uuid,public.payment_import_row[])'),
    ('public.import_execute_payments(public.payment_import_row[],uuid)'),
    ('public.import_preview_payments(uuid,public.payment_import_row[])'),
    ('public.import_preview_payments(public.payment_import_row[],uuid)')
), roots AS (
  SELECT signature, to_regprocedure(signature)::oid AS oid FROM targets
), textual AS (
  SELECT p.oid FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
    AND p.prokind IN ('f', 'p')
    AND p.prosrc ~* '\m(import_execute_payments|import_preview_payments)\M'
), discovered(oid) AS (
  SELECT oid FROM roots WHERE oid IS NOT NULL
  UNION
  SELECT oid FROM textual
  UNION
  SELECT d.objid FROM pg_catalog.pg_depend d
  JOIN discovered parent ON parent.oid = d.refobjid
  WHERE d.classid = 'pg_catalog.pg_proc'::regclass
    AND d.refclassid = 'pg_catalog.pg_proc'::regclass
), candidates AS (
  SELECT oid FROM discovered
  UNION SELECT oid FROM roots -- retain a missing-target marker
)
SELECT r.signature AS legacy_target, p.oid IS NOT NULL AS routine_exists,
       n.nspname AS schema_name, p.oid::regprocedure AS routine,
       EXISTS (SELECT 1 FROM textual t WHERE t.oid = p.oid) AS textual_candidate,
       pg_get_userbyid(p.proowner) AS owner, l.lanname AS language,
       p.prokind, p.prosecdef, p.proconfig, p.provolatile, p.proparallel,
       p.proisstrict, p.proleakproof, p.proacl,
       (SELECT jsonb_agg(jsonb_build_object(
         'grantee', CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,
         'grantor', pg_get_userbyid(a.grantor), 'privilege', a.privilege_type,
         'grantable', a.is_grantable) ORDER BY a.grantee, a.grantor)
        FROM pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
        WHERE p.oid IS NOT NULL) AS expanded_acl,
       (SELECT jsonb_agg(jsonb_build_object(
         'role', role.rolname, 'login', role.rolcanlogin, 'superuser', role.rolsuper,
         'execute', has_function_privilege(role.oid, p.oid, 'EXECUTE'),
         'schema_usage', has_schema_privilege(role.oid, n.oid, 'USAGE'),
         'inherits_owner', pg_has_role(role.oid, p.proowner, 'USAGE'),
         'can_set_owner', pg_has_role(role.oid, p.proowner, 'SET')) ORDER BY role.rolname)
        FROM pg_catalog.pg_roles role
        WHERE p.oid IS NOT NULL AND (role.rolcanlogin OR role.oid = p.proowner
          OR role.rolname IN ('anon', 'authenticated', 'service_role', 'authenticator')))
         AS effective_access,
       CASE WHEN p.prokind IN ('f', 'p') THEN pg_get_functiondef(p.oid) END AS definition
FROM candidates c
LEFT JOIN pg_catalog.pg_proc p ON p.oid = c.oid
LEFT JOIN roots r ON r.oid = p.oid OR (r.oid IS NULL AND c.oid IS NULL)
LEFT JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN pg_catalog.pg_language l ON l.oid = p.prolang
ORDER BY r.signature NULLS LAST, n.nspname, p.oid::regprocedure::text;

SELECT current_setting('transaction_read_only') AS read_only_at_end;
ROLLBACK;

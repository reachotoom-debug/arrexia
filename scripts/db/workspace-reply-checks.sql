-- Shared DO-block fragment. Called with v_expected JSON and v_catalog_sql text.
-- No application functions or customer records are invoked/read.
IF current_user<>'postgres' THEN RAISE EXCEPTION 'Reply runner: installer must be the approved owner postgres; do not change ownership'; END IF;
IF current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999 THEN RAISE EXCEPTION 'Reply runner: only the reviewed PostgreSQL 17 contract is supported'; END IF;
IF pg_is_in_recovery() THEN RAISE EXCEPTION 'Reply runner: replica is not supported'; END IF;
IF NOT has_schema_privilege(current_user,'public','CREATE') THEN RAISE EXCEPTION 'Reply runner: installer cannot create in public'; END IF;
IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role' AND rolbypassrls AND NOT rolsuper)
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated') AND (rolbypassrls OR rolsuper))
 OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role'))<>3 THEN
 RAISE EXCEPTION 'Reply runner: missing or unexpected API role attributes';
END IF;
IF pg_has_role('anon','service_role','USAGE') OR pg_has_role('authenticated','service_role','USAGE')
 OR pg_has_role('anon','postgres','USAGE') OR pg_has_role('authenticated','postgres','USAGE') OR pg_has_role('service_role','postgres','USAGE')
 OR has_schema_privilege('anon','public','CREATE') OR has_schema_privilege('authenticated','public','CREATE') THEN
 RAISE EXCEPTION 'Reply runner: unexpected effective API role access';
END IF;
FOR v_table IN SELECT unnest(ARRAY['workspaces','workspace_members']) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=v_table
   AND c.relkind='r' AND pg_get_userbyid(c.relowner)='postgres' AND c.relrowsecurity AND NOT c.relforcerowsecurity) THEN
  RAISE EXCEPTION 'Reply runner: prerequisite %.% owner/RLS/table mismatch','public',v_table;
 END IF;
END LOOP;
IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.workspaces'::regclass AND attname='id' AND atttypid='uuid'::regtype AND attnotnull AND NOT attisdropped)
 OR NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.workspaces'::regclass AND contype='p' AND convalidated
   AND pg_get_constraintdef(oid)='PRIMARY KEY (id)')
 OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.workspace_members'::regclass AND NOT attisdropped AND attnotnull AND
   ((attname IN ('workspace_id','user_id') AND atttypid='uuid'::regtype) OR (attname='role' AND atttypid='text'::regtype)))<>3
 OR NOT has_table_privilege(current_user,'public.workspace_members','SELECT') THEN
 RAISE EXCEPTION 'Reply runner: prerequisite column/key/read contract mismatch';
END IF;
v_ledger:=to_regclass('supabase_migrations.schema_migrations');
IF v_ledger IS NULL THEN RAISE EXCEPTION 'Reply runner: migration ledger missing; never create or repair it here'; END IF;
SELECT jsonb_object_agg(a.attname,format_type(a.atttypid,a.atttypmod)) INTO v_columns FROM pg_attribute a WHERE a.attrelid=v_ledger AND a.attnum>0 AND NOT a.attisdropped;
IF v_columns IS DISTINCT FROM '{"version":"text","name":"text","statements":"text[]"}'::jsonb
 OR EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=v_ledger AND attnum>0 AND NOT attisdropped AND (attgenerated<>'' OR attidentity<>'')) THEN RAISE EXCEPTION 'Reply runner: unsupported ledger columns/types/generated expressions'; END IF;
SELECT attnum INTO v_version_att FROM pg_attribute WHERE attrelid=v_ledger AND attname='version' AND attnotnull;
IF v_version_att IS NULL OR NOT EXISTS(SELECT 1 FROM pg_constraint c JOIN pg_index i ON i.indexrelid=c.conindid
 WHERE c.conrelid=v_ledger AND c.contype='p' AND c.conkey=ARRAY[v_version_att] AND NOT c.condeferrable AND c.convalidated AND i.indisvalid AND i.indisready)
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=v_ledger AND relkind='r' AND NOT relrowsecurity AND NOT relforcerowsecurity)
 OR EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=v_ledger AND NOT tgisinternal AND tgenabled<>'D') THEN
 RAISE EXCEPTION 'Reply runner: unsupported ledger primary key/RLS/user triggers';
END IF;
IF NOT has_table_privilege(current_user,v_ledger,'SELECT') OR NOT has_table_privilege(current_user,v_ledger,'INSERT')
 OR NOT has_table_privilege(current_user,v_ledger,'UPDATE,DELETE,TRUNCATE') THEN
 RAISE EXCEPTION 'Reply runner: installer lacks ledger read/insert/lock capability; never grant automatically';
END IF;
IF EXISTS(SELECT 1 FROM pg_rewrite r JOIN pg_class c ON c.oid=r.ev_class JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND left(c.relname,16)='workspace_reply_') THEN
 RAISE EXCEPTION 'Reply runner: unexpected rewrite rule in the reply namespace';
END IF;
IF EXISTS(SELECT 1 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_type t ON t.oid=a.atttypid
 WHERE n.nspname='public' AND left(c.relname,16)='workspace_reply_' AND a.attnum>0 AND NOT a.attisdropped AND (a.attcollation<>t.typcollation OR a.attidentity<>'')) THEN
 RAISE EXCEPTION 'Reply runner: unexpected column collation/identity in the reply namespace';
END IF;
EXECUTE v_catalog_sql INTO v_actual;
EXECUTE 'SELECT count(*),coalesce(bool_and(version=$1 AND name=$2 AND statements=ARRAY[$3]::text[]),false) FROM supabase_migrations.schema_migrations WHERE version=$1 OR name=$2'
 INTO v_receipts,v_receipt_exact USING v_version,v_name,v_migration;
IF v_receipts=0 AND v_actual='{}'::jsonb THEN v_state:='READY';
ELSIF v_receipts=1 AND v_receipt_exact AND v_actual=v_expected THEN v_state:='ALREADY_APPLIED';
ELSE RAISE EXCEPTION 'Reply runner: conflicting or incomplete schema/receipt; stop without repair';
END IF;

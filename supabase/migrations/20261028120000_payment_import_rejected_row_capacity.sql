-- F14: fail closed against the one approved post-October baseline.
-- See docs/f14-release-and-rollback.md and scripts/tests/fixtures/f14-approved-baseline.json.
-- Validation and replacement are one atomic statement, including with a runner
-- that continues after SQL errors. No owner or privilege changes are performed.
DO $f14_guard$
DECLARE
  importer oid := to_regprocedure('public.rpc_import_payments(uuid,jsonb,boolean)');
  baseline_proc pg_catalog.pg_proc%ROWTYPE;
  actual jsonb;
  dependencies jsonb;
  expected_dependencies CONSTANT jsonb := '{"relation:clients":"232bc815fbbf682db177559b600fccc8","relation:invoices":"107144c93d963b9031fc2c01291b74d1","relation:payments":"70491a9999f5d08748e36a50bfe74fad","relation:settings":"ee773e13ed06324cec9184867fe7a39c","function:auth.uid()":"1e07c283abf1a9ec400c30d47f30d538","relation:workspaces":"f0f1d2e0843b9502f7733151b7191ee9","function:auth.role()":"026341bde41d3c7b51ad40e6451aac9e","relation:invoice_items":"07cd4fefefb7018a59d6122514a3835c","relation:invoices_view":"22a1bdd2170d10a58fbab8c3eb2b11fe","relation:payments_view":"7fd3833166d65233032961badaa8f969","relation:workspace_members":"a849f40266bffc60611109a1c9cc5b20","function:workspace_business_date(text,timestamp with time zone)":"f2fb86ca3ffb3d237cc24b9f7b00ca1a"}'::jsonb;
  dependency text;
  previous_path text := current_setting('search_path');
BEGIN
  PERFORM pg_catalog.set_config('search_path','pg_catalog, public',true);
  IF importer IS NULL THEN
    RAISE EXCEPTION 'F14 baseline: canonical importer is missing; stop and reconcile the approved baseline';
  END IF;
  SELECT * INTO baseline_proc FROM pg_catalog.pg_proc WHERE oid=importer;
  IF (SELECT count(*) FROM pg_catalog.pg_proc x JOIN pg_catalog.pg_namespace n ON n.oid=x.pronamespace
      WHERE n.nspname='public' AND x.proname='rpc_import_payments') <> 1 THEN
    RAISE EXCEPTION 'F14 baseline: unexpected importer overloads; stop and review';
  END IF;
  IF pg_catalog.pg_get_userbyid(baseline_proc.proowner) IS DISTINCT FROM 'postgres' THEN
    RAISE EXCEPTION 'F14 baseline: importer owner must be postgres; stop; ownership was not changed';
  END IF;
  -- Compare body independently of pg_get_functiondef wrapper rendering. Only
  -- CRLF/LF and outer whitespace are normalized; internal edits fail closed.
  IF pg_catalog.md5(pg_catalog.btrim(pg_catalog.replace(baseline_proc.prosrc,E'\r\n',E'\n'),E' \t\r\n'))
      IS DISTINCT FROM '82be76bb46c533c4505d774ac8d4e649' THEN
    RAISE EXCEPTION 'F14 baseline: importer definition mismatch; stop and compare with d04a697 canonical source';
  END IF;
  actual := jsonb_build_array(baseline_proc.prorettype::regtype::text,baseline_proc.proretset,baseline_proc.prokind,baseline_proc.provolatile,baseline_proc.proparallel,
    baseline_proc.proisstrict,baseline_proc.proleakproof,baseline_proc.procost,baseline_proc.prorows,baseline_proc.pronargdefaults,pg_get_expr(baseline_proc.proargdefaults,0),
    baseline_proc.proargnames,baseline_proc.proconfig,baseline_proc.prosecdef,(SELECT lanname FROM pg_catalog.pg_language WHERE oid=baseline_proc.prolang));
  IF actual IS DISTINCT FROM '["jsonb",false,"f","v","u",false,false,100,0,1,"false",["p_workspace_id","p_rows","p_dry_run"],["search_path=public"],true,"plpgsql"]'::jsonb THEN
    RAISE EXCEPTION 'F14 baseline: importer security/signature/settings mismatch; stop; settings were not changed';
  END IF;
  SELECT jsonb_agg(jsonb_build_object('grantee',CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,
    'grantor',pg_get_userbyid(a.grantor),'privilege',a.privilege_type,'grantable',a.is_grantable)
    ORDER BY CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,pg_get_userbyid(a.grantor))
    INTO actual FROM pg_catalog.aclexplode(coalesce(baseline_proc.proacl,pg_catalog.acldefault('f',baseline_proc.proowner))) a;
  IF actual IS DISTINCT FROM '[{"grantee":"postgres","grantor":"postgres","privilege":"EXECUTE","grantable":false},{"grantee":"service_role","grantor":"postgres","privilege":"EXECUTE","grantable":false}]'::jsonb
    OR NOT pg_catalog.has_function_privilege('service_role',importer,'EXECUTE')
    OR pg_catalog.has_function_privilege('anon',importer,'EXECUTE')
    OR pg_catalog.has_function_privilege('authenticated',importer,'EXECUTE')
    OR pg_catalog.pg_has_role('service_role',baseline_proc.proowner,'USAGE')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated') AND (rolsuper OR rolbypassrls))
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='service_role' AND rolbypassrls AND NOT rolsuper) THEN
    RAISE EXCEPTION 'F14 baseline: importer execution privileges/role protections mismatch; stop; no grants were changed';
  END IF;
  IF pg_catalog.has_table_privilege('authenticated','public.payments','INSERT')
    OR pg_catalog.has_table_privilege('authenticated','public.payments','DELETE')
    OR pg_catalog.has_column_privilege('authenticated','public.payments','amount','UPDATE')
    OR pg_catalog.has_column_privilege('authenticated','public.invoices','amount','UPDATE') THEN
    RAISE EXCEPTION 'F14 baseline: October financial write protections mismatch; stop';
  END IF;
  SELECT baseline.fingerprints INTO dependencies FROM (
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
SELECT jsonb_object_agg(key,md5(replace(value::text,E'\r\n',E'\n')) ORDER BY key) FROM objects
  ) AS baseline(fingerprints);
  FOR dependency IN SELECT jsonb_object_keys(expected_dependencies || coalesce(dependencies,'{}'::jsonb)) LOOP
    IF dependencies->dependency IS DISTINCT FROM expected_dependencies->dependency THEN
      RAISE EXCEPTION 'F14 baseline: dependency mismatch: %; stop and review catalog/source differences',dependency;
    END IF;
  END LOOP;
  PERFORM pg_catalog.set_config('search_path',previous_path,true);
  EXECUTE $f14_replacement$
CREATE OR REPLACE FUNCTION public.rpc_import_payments(
  p_workspace_id uuid,
  p_rows jsonb,
  p_dry_run boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_has_org_id boolean;
  v_has_transaction_fee boolean;
  v_org_id uuid;

  v_row jsonb;
  v_row_id INTEGER := 0;
  v_row_id_string TEXT;
  v_invoice_number_raw TEXT;
  v_invoice_number TEXT;
  v_invoice_id uuid;
  v_client_id uuid;
  v_payment_id uuid;
  v_payment_date date;
  v_amount numeric;
  v_currency text;
  v_method text;
  v_provider text;
  v_status text;
  v_transaction_id text;
  v_transaction_fee numeric;
  v_notes text;
  v_created_at timestamptz;
  v_archived_at timestamptz;
  v_invoice_currency text;
  v_base_status text;
  v_client_is_active boolean;
  v_client_archived_at timestamptz;

  v_remaining numeric;
  v_new_effective numeric;
  v_existing_effective numeric;
  v_release_invoice_id uuid;
  v_batch_found boolean;

  v_error_msg text;
  v_date_str text;
  v_results JSONB := '[]'::JSONB;
  v_result JSONB;
  v_rows_received INTEGER := 0;
  v_inserted INTEGER := 0;
  v_skipped INTEGER := 0;
  v_errors INTEGER := 0;
BEGIN
  -- Validate p_rows is a JSONB array
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'dry_run', COALESCE(p_dry_run, false),
      'rows_received', 0,
      'inserted', 0,
      'skipped', 0,
      'errors', 1,
      'results', jsonb_build_array(jsonb_build_object(
        'rowId', '0',
        'status', 'failed',
        'payment_id', NULL,
        'error', 'p_rows must be a JSON array'
      ))
    );
  END IF;

  v_rows_received := jsonb_array_length(p_rows);

  -- If dry_run, return structure without inserting
  IF p_dry_run THEN
    RETURN jsonb_build_object(
      'ok', true,
      'dry_run', true,
      'rows_received', v_rows_received,
      'inserted', 0,
      'skipped', 0,
      'errors', 0,
      'results', v_results
    );
  END IF;

  -- Detect if payments table has optional columns
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'payments'
      AND column_name = 'organization_id'
  ) INTO v_has_org_id;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'payments'
      AND column_name = 'transaction_fee'
  ) INTO v_has_transaction_fee;

  -- Get workspace organization_id (only if needed)
  IF v_has_org_id THEN
    SELECT organization_id INTO v_org_id
    FROM workspaces
    WHERE id = p_workspace_id
    LIMIT 1;
  END IF;

  -- Validate workspace exists (fatal error)
  IF NOT EXISTS (SELECT 1 FROM workspaces WHERE id = p_workspace_id) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'dry_run', false,
      'rows_received', v_rows_received,
      'inserted', 0,
      'skipped', v_rows_received,
      'errors', v_rows_received,
      'results', jsonb_build_array(jsonb_build_object(
        'rowId', '0',
        'status', 'failed',
        'payment_id', NULL,
        'error', format('Workspace not found: %s', p_workspace_id)
      ))
    );
  END IF;

  -- Batch overpayment tracking (session-local temp tables)
  DROP TABLE IF EXISTS _payment_import_capacity;
  CREATE TEMP TABLE _payment_import_capacity (
    invoice_id uuid PRIMARY KEY,
    remaining numeric NOT NULL
  ) ON COMMIT DELETE ROWS;

  DROP TABLE IF EXISTS _payment_import_tx_batch;
  CREATE TEMP TABLE _payment_import_tx_batch (
    transaction_id text PRIMARY KEY,
    effective_amount numeric NOT NULL,
    invoice_id uuid NOT NULL
  ) ON COMMIT DELETE ROWS;

  -- Process each row
  FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows)
  LOOP
    v_row_id := v_row_id + 1;
    v_payment_id := NULL;
    v_error_msg := NULL;
    v_row_id_string := COALESCE(v_row->>'rowId', v_row->>'row_id', v_row_id::TEXT);

    BEGIN
      -- Extract and validate required fields
      v_invoice_number_raw := NULLIF(TRIM(COALESCE(v_row->>'invoice_number', '')), '');
      v_date_str := NULLIF(TRIM(COALESCE(v_row->>'payment_date', '')), '');
      v_amount := NULLIF(COALESCE(v_row->>'amount', ''), '')::numeric;

      -- Validate invoice_number
      IF v_invoice_number_raw IS NULL OR v_invoice_number_raw = '' THEN
        v_error_msg := 'Missing invoice_number';
        v_skipped := v_skipped + 1;
        v_errors := v_errors + 1;
      ELSE
        -- Parse invoice_number: trim, if contains spaces, take first token
        v_invoice_number := v_invoice_number_raw;
        IF POSITION(' ' IN v_invoice_number) > 0 THEN
          v_invoice_number := SPLIT_PART(v_invoice_number, ' ', 1);
        END IF;

        -- Parse payment_date (accepts YYYY-MM-DD, MM/DD/YYYY, M/D/YYYY, DD-MM-YYYY)
        IF v_date_str IS NULL OR v_date_str = '' THEN
          v_error_msg := 'Missing payment_date';
          v_skipped := v_skipped + 1;
          v_errors := v_errors + 1;
        ELSE
          -- Try ISO format first (YYYY-MM-DD)
          BEGIN
            v_payment_date := v_date_str::date;
          EXCEPTION WHEN OTHERS THEN
            -- Try MM/DD/YYYY or M/D/YYYY
            IF v_date_str LIKE '%/%' THEN
              BEGIN
                v_payment_date := TO_DATE(v_date_str, 'MM/DD/YYYY');
              EXCEPTION WHEN OTHERS THEN
                BEGIN
                  v_payment_date := TO_DATE(v_date_str, 'M/D/YYYY');
                EXCEPTION WHEN OTHERS THEN
                  v_error_msg := format('Invalid date format: %s (expected YYYY-MM-DD, MM/DD/YYYY, M/D/YYYY, or DD-MM-YYYY)', v_date_str);
                  v_skipped := v_skipped + 1;
                  v_errors := v_errors + 1;
                END;
              END;
            -- Try DD-MM-YYYY
            ELSIF v_date_str LIKE '%-%-%' AND POSITION('-' IN v_date_str) < 5 THEN
              BEGIN
                v_payment_date := TO_DATE(v_date_str, 'DD-MM-YYYY');
              EXCEPTION WHEN OTHERS THEN
                v_error_msg := format('Invalid date format: %s (expected YYYY-MM-DD, MM/DD/YYYY, M/D/YYYY, or DD-MM-YYYY)', v_date_str);
                v_skipped := v_skipped + 1;
                v_errors := v_errors + 1;
              END;
            ELSE
              v_error_msg := format('Invalid date format: %s (expected YYYY-MM-DD, MM/DD/YYYY, M/D/YYYY, or DD-MM-YYYY)', v_date_str);
              v_skipped := v_skipped + 1;
              v_errors := v_errors + 1;
            END IF;
          END;

          -- Validate amount
          IF v_error_msg IS NULL THEN
            IF v_amount IS NULL THEN
              v_error_msg := 'Missing amount';
              v_skipped := v_skipped + 1;
              v_errors := v_errors + 1;
            ELSIF v_amount <= 0 THEN
              v_error_msg := format('Amount must be positive, got: %s', v_amount);
              v_skipped := v_skipped + 1;
              v_errors := v_errors + 1;
            ELSE
              -- Extract optional fields
              v_currency := NULLIF(UPPER(TRIM(COALESCE(v_row->>'currency', ''))), '');
              v_method := NULLIF(TRIM(COALESCE(v_row->>'method', '')), '');
              v_provider := NULLIF(TRIM(COALESCE(v_row->>'payment_provider', '')), '');
              v_status := LOWER(TRIM(COALESCE(v_row->>'status', 'completed')));
              v_transaction_id := NULLIF(TRIM(COALESCE(v_row->>'transaction_id', '')), '');
              v_notes := NULLIF(TRIM(COALESCE(v_row->>'notes', '')), '');
              IF v_has_transaction_fee THEN
                v_transaction_fee := COALESCE((NULLIF(v_row->>'transaction_fee', ''))::numeric, 0);
              ELSE
                v_transaction_fee := 0;
              END IF;
              v_created_at := NULLIF(COALESCE(v_row->>'created_at', ''), '')::timestamptz;
              v_archived_at := NULLIF(COALESCE(v_row->>'archived_at', ''), '')::timestamptz;

              -- Validate explicit currency only; blank resolves from invoice after lookup
              IF v_currency IS NOT NULL THEN
                IF LENGTH(v_currency) <> 3 OR NOT (v_currency ~ '^[A-Z]{3}$') THEN
                  v_error_msg := format('Invalid currency: %s (must be 3-letter ISO code)', v_currency);
                  v_skipped := v_skipped + 1;
                  v_errors := v_errors + 1;
                END IF;
              END IF;

              IF v_error_msg IS NULL THEN
                -- Default status to completed if blank
                IF v_status IS NULL OR v_status = '' THEN
                  v_status := 'completed';
                END IF;

                -- Validate status
                IF v_status NOT IN ('completed', 'pending', 'failed') THEN
                  v_error_msg := format('Invalid status: %s (must be completed, pending, or failed)', v_status);
                  v_skipped := v_skipped + 1;
                  v_errors := v_errors + 1;
                ELSE
                  -- Find invoice by workspace_id + invoice_number (exact match after normalization)
                  -- Resolve client_id from invoice (do not trust CSV)
                  SELECT id, client_id, currency
                  INTO v_invoice_id, v_client_id, v_invoice_currency
                  FROM invoices
                  WHERE workspace_id = p_workspace_id
                    AND invoice_number = v_invoice_number
                    AND archived_at IS NULL
                  LIMIT 1;

                  IF v_invoice_id IS NULL THEN
                    v_error_msg := format('Invoice not found: %s', v_invoice_number);
                    v_skipped := v_skipped + 1;
                    v_errors := v_errors + 1;
                  ELSE
                    -- Use invoice currency if CSV currency is empty
                    IF v_currency IS NULL OR v_currency = '' THEN
                      v_currency := COALESCE(v_invoice_currency, 'USD');
                    END IF;

                    -- Invoice row lock (shared serialization point with manual payment RPCs)
                    PERFORM 1
                    FROM invoices
                    WHERE id = v_invoice_id
                      AND workspace_id = p_workspace_id
                    FOR UPDATE;

                    -- PAY-IMP-NEW-001: lifecycle parity with rpc_create_payment_manual
                    v_base_status := NULL;
                    SELECT iv.base_status
                    INTO v_base_status
                    FROM invoices_view iv
                    WHERE iv.id = v_invoice_id
                      AND iv.workspace_id = p_workspace_id;

                    IF v_base_status IS NULL THEN
                      v_error_msg := format('Invoice not found: %s', v_invoice_number);
                      v_skipped := v_skipped + 1;
                      v_errors := v_errors + 1;
                    ELSIF v_base_status = 'void' THEN
                      v_error_msg := 'Cannot create payment for void invoice';
                      v_skipped := v_skipped + 1;
                      v_errors := v_errors + 1;
                    ELSIF v_base_status = 'draft' THEN
                      v_error_msg := 'Cannot create payment for draft invoice. Invoice must be sent first.';
                      v_skipped := v_skipped + 1;
                      v_errors := v_errors + 1;
                    ELSE
                      v_client_is_active := NULL;
                      v_client_archived_at := NULL;
                      SELECT c.is_active, c.archived_at
                      INTO v_client_is_active, v_client_archived_at
                      FROM clients c
                      WHERE c.id = v_client_id
                        AND c.workspace_id = p_workspace_id;

                      IF NOT FOUND THEN
                        v_error_msg := 'Client not found';
                        v_skipped := v_skipped + 1;
                        v_errors := v_errors + 1;
                      ELSIF v_client_archived_at IS NOT NULL THEN
                        v_error_msg := 'Cannot create payment for archived client';
                        v_skipped := v_skipped + 1;
                        v_errors := v_errors + 1;
                      ELSIF v_client_is_active IS NOT TRUE THEN
                        v_error_msg := 'Cannot create payment for inactive client';
                        v_skipped := v_skipped + 1;
                        v_errors := v_errors + 1;
                      END IF;
                    END IF;

                    IF v_error_msg IS NULL THEN
                    -- Overpayment guard (authoritative; matches invoices_view semantics)
                    INSERT INTO _payment_import_capacity (invoice_id, remaining)
                    SELECT iv.id, iv.outstanding
                    FROM invoices_view iv
                    WHERE iv.id = v_invoice_id
                      AND iv.workspace_id = p_workspace_id
                    ON CONFLICT (invoice_id) DO NOTHING;

                    v_new_effective := CASE
                      WHEN v_status IS NULL OR v_status IN ('completed', 'paid') THEN v_amount
                      ELSE 0
                    END;

                    v_existing_effective := 0;
                    v_release_invoice_id := v_invoice_id;
                    v_batch_found := false;

                    IF v_transaction_id IS NOT NULL AND v_transaction_id <> '' THEN
                      SELECT effective_amount, invoice_id
                      INTO v_existing_effective, v_release_invoice_id
                      FROM _payment_import_tx_batch
                      WHERE transaction_id = v_transaction_id;

                      v_batch_found := FOUND;

                      IF NOT v_batch_found THEN
                        SELECT
                          p.invoice_id,
                          CASE
                            WHEN p.status IS NULL OR p.status IN ('completed', 'paid')
                            THEN COALESCE(p.net_amount, p.amount)
                            ELSE 0
                          END
                        INTO v_release_invoice_id, v_existing_effective
                        FROM payments p
                        WHERE p.workspace_id = p_workspace_id
                          AND p.transaction_id = v_transaction_id
                          AND p.archived_at IS NULL
                        LIMIT 1;

                        v_existing_effective := COALESCE(v_existing_effective, 0);
                        v_release_invoice_id := COALESCE(v_release_invoice_id, v_invoice_id);
                      END IF;

                      UPDATE _payment_import_capacity
                      SET remaining = remaining + v_existing_effective
                      WHERE invoice_id = v_release_invoice_id;
                    END IF;

                    SELECT remaining
                    INTO v_remaining
                    FROM _payment_import_capacity
                    WHERE invoice_id = v_invoice_id;

                    IF v_new_effective > COALESCE(v_remaining, 0) + 0.01 THEN
                      -- The row exception handler rolls back capacity/tracking and counts once.
                      RAISE EXCEPTION USING MESSAGE = format(
                        'Payment exceeds invoice outstanding balance. Invoice %s: payment %s, available %s.',
                        v_invoice_number,
                        v_amount,
                        GREATEST(COALESCE(v_remaining, 0), 0)
                      );
                    ELSE
                      UPDATE _payment_import_capacity
                      SET remaining = remaining - v_new_effective
                      WHERE invoice_id = v_invoice_id;

                      IF v_transaction_id IS NOT NULL AND v_transaction_id <> '' THEN
                        INSERT INTO _payment_import_tx_batch (transaction_id, effective_amount, invoice_id)
                        VALUES (v_transaction_id, v_new_effective, v_invoice_id)
                        ON CONFLICT (transaction_id) DO UPDATE
                        SET effective_amount = EXCLUDED.effective_amount,
                            invoice_id = EXCLUDED.invoice_id;
                      END IF;

                    -- Insert payment using ON CONFLICT for deduplication
                    -- Matches unique index: payments_workspace_transaction_id_unique
                    -- NEVER references net_amount (generated always or computed)
                    IF v_has_org_id AND v_has_transaction_fee THEN
                      INSERT INTO payments (
                        workspace_id,
                        organization_id,
                        invoice_id,
                        client_id,
                        payment_date,
                        amount,
                        currency,
                        method,
                        payment_provider,
                        status,
                        transaction_id,
                        transaction_fee,
                        notes,
                        created_at,
                        archived_at
                      )
                      VALUES (
                        p_workspace_id,
                        v_org_id,
                        v_invoice_id,
                        v_client_id,
                        v_payment_date,
                        v_amount,
                        v_currency,
                        v_method,
                        v_provider,
                        v_status,
                        v_transaction_id,
                        v_transaction_fee,
                        v_notes,
                        COALESCE(v_created_at, NOW()),
                        v_archived_at
                      )
                      ON CONFLICT (workspace_id, transaction_id)
                      WHERE archived_at IS NULL AND transaction_id IS NOT NULL AND transaction_id != ''
                      DO UPDATE SET
                        invoice_id = EXCLUDED.invoice_id,
                        client_id = EXCLUDED.client_id,
                        amount = EXCLUDED.amount,
                        currency = EXCLUDED.currency,
                        payment_date = EXCLUDED.payment_date,
                        method = EXCLUDED.method,
                        payment_provider = EXCLUDED.payment_provider,
                        status = EXCLUDED.status,
                        transaction_fee = EXCLUDED.transaction_fee,
                        notes = EXCLUDED.notes,
                        updated_at = NOW()
                      RETURNING id INTO v_payment_id;
                    ELSIF v_has_org_id THEN
                      INSERT INTO payments (
                        workspace_id,
                        organization_id,
                        invoice_id,
                        client_id,
                        payment_date,
                        amount,
                        currency,
                        method,
                        payment_provider,
                        status,
                        transaction_id,
                        notes,
                        created_at,
                        archived_at
                      )
                      VALUES (
                        p_workspace_id,
                        v_org_id,
                        v_invoice_id,
                        v_client_id,
                        v_payment_date,
                        v_amount,
                        v_currency,
                        v_method,
                        v_provider,
                        v_status,
                        v_transaction_id,
                        v_notes,
                        COALESCE(v_created_at, NOW()),
                        v_archived_at
                      )
                      ON CONFLICT (workspace_id, transaction_id)
                      WHERE archived_at IS NULL AND transaction_id IS NOT NULL AND transaction_id != ''
                      DO UPDATE SET
                        invoice_id = EXCLUDED.invoice_id,
                        client_id = EXCLUDED.client_id,
                        amount = EXCLUDED.amount,
                        currency = EXCLUDED.currency,
                        payment_date = EXCLUDED.payment_date,
                        method = EXCLUDED.method,
                        payment_provider = EXCLUDED.payment_provider,
                        status = EXCLUDED.status,
                        notes = EXCLUDED.notes,
                        updated_at = NOW()
                      RETURNING id INTO v_payment_id;
                    ELSIF v_has_transaction_fee THEN
                      INSERT INTO payments (
                        workspace_id,
                        invoice_id,
                        client_id,
                        payment_date,
                        amount,
                        currency,
                        method,
                        payment_provider,
                        status,
                        transaction_id,
                        transaction_fee,
                        notes,
                        created_at,
                        archived_at
                      )
                      VALUES (
                        p_workspace_id,
                        v_invoice_id,
                        v_client_id,
                        v_payment_date,
                        v_amount,
                        v_currency,
                        v_method,
                        v_provider,
                        v_status,
                        v_transaction_id,
                        v_transaction_fee,
                        v_notes,
                        COALESCE(v_created_at, NOW()),
                        v_archived_at
                      )
                      ON CONFLICT (workspace_id, transaction_id)
                      WHERE archived_at IS NULL AND transaction_id IS NOT NULL AND transaction_id != ''
                      DO UPDATE SET
                        invoice_id = EXCLUDED.invoice_id,
                        client_id = EXCLUDED.client_id,
                        amount = EXCLUDED.amount,
                        currency = EXCLUDED.currency,
                        payment_date = EXCLUDED.payment_date,
                        method = EXCLUDED.method,
                        payment_provider = EXCLUDED.payment_provider,
                        status = EXCLUDED.status,
                        transaction_fee = EXCLUDED.transaction_fee,
                        notes = EXCLUDED.notes,
                        updated_at = NOW()
                      RETURNING id INTO v_payment_id;
                    ELSE
                      INSERT INTO payments (
                        workspace_id,
                        invoice_id,
                        client_id,
                        payment_date,
                        amount,
                        currency,
                        method,
                        payment_provider,
                        status,
                        transaction_id,
                        notes,
                        created_at,
                        archived_at
                      )
                      VALUES (
                        p_workspace_id,
                        v_invoice_id,
                        v_client_id,
                        v_payment_date,
                        v_amount,
                        v_currency,
                        v_method,
                        v_provider,
                        v_status,
                        v_transaction_id,
                        v_notes,
                        COALESCE(v_created_at, NOW()),
                        v_archived_at
                      )
                      ON CONFLICT (workspace_id, transaction_id)
                      WHERE archived_at IS NULL AND transaction_id IS NOT NULL AND transaction_id != ''
                      DO UPDATE SET
                        invoice_id = EXCLUDED.invoice_id,
                        client_id = EXCLUDED.client_id,
                        amount = EXCLUDED.amount,
                        currency = EXCLUDED.currency,
                        payment_date = EXCLUDED.payment_date,
                        method = EXCLUDED.method,
                        payment_provider = EXCLUDED.payment_provider,
                        status = EXCLUDED.status,
                        notes = EXCLUDED.notes,
                        updated_at = NOW()
                      RETURNING id INTO v_payment_id;
                    END IF;

                    IF v_payment_id IS NOT NULL THEN
                      v_inserted := v_inserted + 1;
                    END IF;
                    END IF; -- overpayment guard else
                    END IF; -- lifecycle guard (skip overpay/insert when invoice/client invalid)
                  END IF;
                END IF;
              END IF;
            END IF;
          END IF;
        END IF;
      END IF;

    EXCEPTION WHEN OTHERS THEN
      -- Catch any other errors and return as failed row (do not throw)
      v_error_msg := SQLERRM;
      v_skipped := v_skipped + 1;
      v_errors := v_errors + 1;
    END;

    -- Build result object for this row (always return a result, even on error)
    IF v_error_msg IS NULL AND v_payment_id IS NOT NULL THEN
      v_result := jsonb_build_object(
        'rowId', v_row_id_string,
        'status', 'ok',
        'payment_id', v_payment_id,
        'error', NULL
      );
    ELSE
      v_result := jsonb_build_object(
        'rowId', v_row_id_string,
        'status', 'failed',
        'payment_id', NULL,
        'error', COALESCE(v_error_msg, 'Unknown error')
      );
    END IF;

    -- Append to results array
    v_results := v_results || jsonb_build_array(v_result);
  END LOOP;

  -- Return structured JSONB response
  RETURN jsonb_build_object(
    'ok', (v_errors = 0),
    'dry_run', false,
    'rows_received', v_rows_received,
    'inserted', v_inserted,
    'skipped', v_skipped,
    'errors', v_errors,
    'results', v_results
  );
END;
$$;
$f14_replacement$;
END;
$f14_guard$;

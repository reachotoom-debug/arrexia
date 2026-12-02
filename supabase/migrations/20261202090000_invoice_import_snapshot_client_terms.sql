-- Snapshot agreeing client terms only on new grouped imports.
-- Keep the current import function, signature, grants and financial calculations.
begin;

do $migration$
declare
  -- Use the same CRLF normalization as the guarded function fingerprint.
  definition text := replace(
    pg_get_functiondef('public.internal_import_invoices_grouped(uuid,jsonb,boolean)'::regprocedure),
    chr(13)||chr(10), chr(10)
  );
  original_insert constant text := $original$
        INSERT INTO public.invoices (
          workspace_id, organization_id, client_id, invoice_number, issue_date, due_date, currency, status, po_number, notes,
          amount
        )
        VALUES (
          p_workspace_id,
          CASE WHEN v_has_org_id THEN v_org_id ELSE NULL END,
          v_client_id,
          v_inv,
          (v_row->>'issue_date')::date,
          (v_row->>'due_date')::date,
          COALESCE(NULLIF(UPPER(LEFT(TRIM(v_row->>'currency'),3)),'')::char(3), v_default_currency),
          LOWER(TRIM(v_row->>'status')),
          NULLIF(v_row->>'po_number',''),
          NULLIF(v_row->>'notes',''),
          0
        )
        RETURNING id INTO v_invoice_id;
$original$;
  revised_insert constant text := $revised$
        INSERT INTO public.invoices (
          workspace_id, organization_id, client_id, invoice_number, issue_date, due_date, currency, status, po_number, notes,
          amount, payment_terms, payment_terms_days
        )
        SELECT
          p_workspace_id,
          CASE WHEN v_has_org_id THEN v_org_id ELSE NULL END,
          v_client_id,
          v_inv,
          (v_row->>'issue_date')::date,
          (v_row->>'due_date')::date,
          COALESCE(NULLIF(UPPER(LEFT(TRIM(v_row->>'currency'),3)),'')::char(3), v_default_currency),
          LOWER(TRIM(v_row->>'status')),
          NULLIF(v_row->>'po_number',''),
          NULLIF(v_row->>'notes',''),
          0,
          CASE terms.days
            WHEN 0 THEN 'due_on_receipt'
            WHEN 7 THEN 'net_7'
            WHEN 15 THEN 'net_15'
            WHEN 30 THEN 'net_30'
            WHEN 45 THEN 'net_45'
            WHEN 60 THEN 'net_60'
            ELSE CASE WHEN terms.days IS NOT NULL THEN 'custom' END
          END,
          terms.days
        FROM (SELECT 1) AS invoice_row
        LEFT JOIN LATERAL (
          SELECT days
          FROM (
            SELECT COALESCE(
              c.payment_terms_days,
              CASE
                WHEN lower(btrim(c.payment_terms)) = 'due_on_receipt' THEN 0
                ELSE substring(lower(btrim(c.payment_terms)) FROM '^(?:net[_ ]?)?([0-9]{1,3})$')::integer
              END
            ) AS days
            FROM public.clients c
            WHERE c.id = v_client_id AND c.workspace_id = p_workspace_id
          ) AS client_terms
          WHERE days BETWEEN 0 AND 365
            AND days = (v_row->>'due_date')::date - (v_row->>'issue_date')::date
        ) AS terms ON true
        RETURNING id INTO v_invoice_id;
$revised$;
begin
  if length(definition) - length(replace(definition, original_insert, ''))
     <> length(original_insert) then
    raise exception 'Expected exactly one reviewed grouped invoice import insert';
  end if;
  execute replace(definition, original_insert, revised_insert);
end
$migration$;

commit;

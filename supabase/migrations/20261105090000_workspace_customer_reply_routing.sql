-- The phase-one status operation requires a session owner/admin actor. Jobs
-- must not impersonate one. This read-only interface exposes only active routing.
BEGIN;
DO $guard$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Install customer reply routing as postgres; do not change ownership automatically';
  END IF;
  IF to_regprocedure('public.rpc_workspace_reply(uuid,uuid,text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Verified workspace reply phase-one schema is required';
  END IF;
END;
$guard$;
CREATE FUNCTION public.rpc_customer_reply_address(p_workspace uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT jsonb_build_object('workspace_id', w.id, 'address', r.verified_address)
  FROM public.workspaces AS w
  LEFT JOIN public.workspace_reply_addresses AS r
    ON r.workspace_id = w.id AND r.verified_at IS NOT NULL
  WHERE w.id = p_workspace;
$function$;
REVOKE ALL ON FUNCTION public.rpc_customer_reply_address(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_customer_reply_address(uuid) TO service_role;
COMMENT ON FUNCTION public.rpc_customer_reply_address(uuid) IS
  'Service-only active reply destination. Caller must authorize the invoice workspace. No pending addresses or verification tokens.';
COMMIT;

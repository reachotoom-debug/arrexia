-- Phase 1 only: verified destinations are NOT consumed by invoice/reminder delivery.
BEGIN;
CREATE TABLE public.workspace_reply_addresses (
  workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  verified_address text,
  verified_at timestamptz,
  pending_request_id uuid,
  revision bigint NOT NULL DEFAULT 0,
  CHECK ((verified_address IS NULL) = (verified_at IS NULL))
);
CREATE TABLE public.workspace_reply_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  address text NOT NULL CHECK (length(address) <= 320 AND address !~ E'[\r\n]'),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  requested_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','superseded','cancelled','consumed')),
  delivery text NOT NULL DEFAULT 'pending' CHECK (delivery IN ('pending','sent','failed','uncertain')),
  consumed_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX workspace_reply_requests_workspace_time ON public.workspace_reply_requests(workspace_id,created_at);
CREATE INDEX workspace_reply_requests_actor_time ON public.workspace_reply_requests(requested_by,created_at);
CREATE UNIQUE INDEX workspace_reply_one_pending ON public.workspace_reply_requests(workspace_id) WHERE state='pending';
CREATE TABLE public.workspace_reply_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  request_id uuid,
  actor_user_id uuid,
  event text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.workspace_reply_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_reply_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_reply_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workspace_reply_addresses,public.workspace_reply_requests,public.workspace_reply_audit FROM PUBLIC,anon,authenticated,service_role;

-- Service-only transport. Actor IDs must come from server-authenticated sessions.
-- Confirmation proves possession of the current workspace/address-bound token.
CREATE FUNCTION public.rpc_workspace_reply(
  p_workspace uuid,p_actor uuid,p_operation text,p_address text DEFAULT NULL,p_token_hash text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $function$
DECLARE
  v_request public.workspace_reply_requests%ROWTYPE;
  v_route public.workspace_reply_addresses%ROWTYPE;
  v_now timestamptz;
BEGIN
  IF p_operation NOT IN ('status','request','resend','cancel','confirm','delivery_sent','delivery_failed','delivery_uncertain') OR p_operation IS NULL THEN
    RAISE EXCEPTION 'Invalid reply verification operation' USING ERRCODE='22023';
  END IF;
  -- Serialize requester limits across workspaces, then this workspace's lifecycle.
  IF p_operation IN ('request','resend') THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('reply-actor:'||p_actor::text,0));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('reply-workspace:'||p_workspace::text,0));
  IF p_operation <> 'confirm' THEN
    PERFORM 1 FROM public.workspace_members WHERE workspace_id=p_workspace AND user_id=p_actor AND role IN ('owner','admin') FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Workspace owner or admin required' USING ERRCODE='42501'; END IF;
  END IF;
  v_now := clock_timestamp();
  IF p_operation='status' THEN
    SELECT * INTO v_route FROM public.workspace_reply_addresses WHERE workspace_id=p_workspace;
  ELSE
    INSERT INTO public.workspace_reply_addresses(workspace_id) VALUES(p_workspace) ON CONFLICT DO NOTHING;
    SELECT * INTO v_route FROM public.workspace_reply_addresses WHERE workspace_id=p_workspace FOR UPDATE;
  END IF;
  SELECT * INTO v_request FROM public.workspace_reply_requests WHERE id=v_route.pending_request_id AND workspace_id=p_workspace;
  IF p_operation IN ('request','resend') THEN
    IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid verification digest'; END IF;
    IF EXISTS(SELECT 1 FROM public.workspace_reply_requests WHERE workspace_id=p_workspace AND created_at>v_now-interval '60 seconds')
      OR (SELECT count(*) FROM public.workspace_reply_requests WHERE workspace_id=p_workspace AND created_at>v_now-interval '1 hour') >= 5
      OR (SELECT count(*) FROM public.workspace_reply_requests WHERE requested_by=p_actor AND created_at>v_now-interval '1 hour') >= 10
    THEN RAISE EXCEPTION 'Verification limit reached; try later' USING ERRCODE='P0001'; END IF;
    IF p_operation='resend' THEN
      IF v_request.id IS NULL OR v_request.state <> 'pending' THEN RAISE EXCEPTION 'No pending verification'; END IF;
      p_address := v_request.address;
    END IF;
    IF p_address IS NULL OR length(p_address)>320 OR p_address !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' THEN RAISE EXCEPTION 'Invalid reply address'; END IF;
    UPDATE public.workspace_reply_requests SET state='superseded' WHERE workspace_id=p_workspace AND state='pending';
    INSERT INTO public.workspace_reply_requests(workspace_id,address,token_hash,requested_by,created_at,expires_at)
      VALUES(p_workspace,p_address,p_token_hash,p_actor,v_now,v_now+interval '24 hours') RETURNING * INTO v_request;
    UPDATE public.workspace_reply_addresses SET pending_request_id=v_request.id,revision=revision+1 WHERE workspace_id=p_workspace;
    INSERT INTO public.workspace_reply_audit(workspace_id,request_id,actor_user_id,event) VALUES(p_workspace,v_request.id,p_actor,p_operation);
  ELSIF p_operation='confirm' THEN
    IF v_request.id IS NULL OR v_request.token_hash IS DISTINCT FROM p_token_hash OR v_request.state<>'pending' OR v_request.expires_at<=v_now THEN
      RAISE EXCEPTION 'Verification link is invalid or expired';
    END IF;
    UPDATE public.workspace_reply_addresses SET verified_address=v_request.address,verified_at=v_now,pending_request_id=NULL,revision=revision+1 WHERE workspace_id=p_workspace;
    UPDATE public.workspace_reply_requests SET state='consumed',consumed_at=v_now WHERE id=v_request.id;
    INSERT INTO public.workspace_reply_audit(workspace_id,request_id,actor_user_id,event) VALUES(p_workspace,v_request.id,NULL,'activated');
    RETURN jsonb_build_object('confirmed',true);
  ELSIF p_operation='cancel' THEN
    UPDATE public.workspace_reply_requests SET state='cancelled' WHERE id=v_request.id AND state='pending';
    UPDATE public.workspace_reply_addresses SET pending_request_id=NULL,revision=revision+1 WHERE workspace_id=p_workspace;
    INSERT INTO public.workspace_reply_audit(workspace_id,request_id,actor_user_id,event) VALUES(p_workspace,v_request.id,p_actor,'cancelled');
    v_request := NULL;
  ELSIF p_operation LIKE 'delivery_%' THEN
    -- A late provider response cannot change a superseded request or active address.
    IF v_request.id IS NOT NULL AND v_request.token_hash=p_token_hash AND v_request.state='pending' THEN
      UPDATE public.workspace_reply_requests SET delivery=substring(p_operation from 10) WHERE id=v_request.id RETURNING * INTO v_request;
      INSERT INTO public.workspace_reply_audit(workspace_id,request_id,actor_user_id,event) VALUES(p_workspace,v_request.id,p_actor,p_operation);
    END IF;
  END IF;
  RETURN jsonb_build_object('active',v_route.verified_address,'verifiedAt',v_route.verified_at,
    'pending',CASE WHEN v_request.id IS NULL THEN NULL ELSE jsonb_build_object('address',v_request.address,'expiresAt',v_request.expires_at,'delivery',v_request.delivery) END);
END;
$function$;
REVOKE ALL ON FUNCTION public.rpc_workspace_reply(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_workspace_reply(uuid,uuid,text,text,text) TO service_role;
COMMIT;

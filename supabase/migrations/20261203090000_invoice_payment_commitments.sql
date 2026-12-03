begin;

create table public.invoice_payment_commitment_events (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  event_sequence integer not null check (event_sequence > 0),
  commitment_id uuid not null,
  terms_version integer not null check (terms_version > 0),
  operation text not null check (operation in ('record','amend','cancel','attribute','fulfill')),
  actor_id uuid not null,
  occurred_at timestamptz not null,
  terms_recorded_at timestamptz not null,
  terms_recorded_on date not null,
  promised_on date not null,
  promised_amount numeric not null check (promised_amount > 0),
  currency text not null,
  reason text,
  -- Keep the immutable receipt reference even if the payment is later removed.
  payment_id uuid unique,
  payment_date date,
  payment_amount numeric,
  attributed_amount numeric,
  primary key (workspace_id, invoice_id, event_sequence),
  check ((operation in ('attribute','fulfill')) = (payment_id is not null)),
  check (payment_id is null or (payment_date is not null and attributed_amount is not null
    and payment_amount is not null and attributed_amount > 0 and attributed_amount <= payment_amount))
);

create index invoice_commitment_evidence_idx on public.invoice_payment_commitment_events
  (workspace_id, invoice_id, commitment_id, terms_version) where payment_id is not null;

alter table public.invoice_payment_commitment_events enable row level security;
revoke all on public.invoice_payment_commitment_events from public, anon, authenticated, service_role;

create function public.invoice_commitment_business_date(p_workspace_id uuid, p_instant timestamptz)
returns date language sql stable set search_path = pg_catalog, public as $$
  select (p_instant at time zone coalesce(
    (select t.name from public.settings s join pg_catalog.pg_timezone_names t on t.name = s.timezone
     where s.workspace_id = p_workspace_id), 'UTC'))::date;
$$;

create function public.invoice_commitment_currency_scale(p_currency text)
returns integer language sql immutable set search_path = pg_catalog as $$
  select case
    when p_currency in ('BIF','CLP','DJF','GNF','ISK','JPY','KMF','KRW','PYG','RWF','UGX','UYI','VND','VUV','XAF','XOF','XPF') then 0
    when p_currency in ('BHD','IQD','JOD','KWD','LYD','OMR','TND') then 3
    when p_currency in ('CLF','UYW') then 4 else 2 end;
$$;

create function public.read_invoice_payment_commitments(p_workspace_id uuid, p_invoice_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  v_today date;
  v_result jsonb;
begin
  if not exists (select 1 from public.workspace_members m where m.workspace_id = p_workspace_id and m.user_id = auth.uid()) then
    raise exception 'Workspace access denied' using errcode = '42501';
  end if;
  if p_invoice_ids is null or cardinality(p_invoice_ids) > 50 or array_position(p_invoice_ids, null) is not null then
    raise exception 'Invalid invoice batch' using errcode = '22023';
  end if;
  if exists (
    select 1 from unnest(p_invoice_ids) as wanted(id)
    where not exists (select 1 from public.invoices i where i.id = wanted.id and i.workspace_id = p_workspace_id)
  ) then raise exception 'Invoice scope denied' using errcode = '42501'; end if;
  v_today := public.invoice_commitment_business_date(p_workspace_id, statement_timestamp());

  select coalesce(jsonb_object_agg(i.id, case when e.event_sequence is null
    then jsonb_build_object('state','none')
    else jsonb_build_object(
      'state', case
        when e.operation = 'cancel' then 'canceled'
        when upper(btrim(i.currency)) is distinct from e.currency or f.outstanding is null
          or (e.operation = 'fulfill' and (evidence.total is null or evidence.total < e.promised_amount))
          or coalesce(evidence.invalid,false) then 'needs_review'
        when e.operation = 'fulfill' then case when evidence.reached_on > e.promised_on then 'fulfilled_late' else 'fulfilled' end
        when i.archived_at is not null or f.base_status::text in ('draft','void') then 'invoice_closed'
        when f.outstanding <= 0 then 'settled_unverified'
        when e.promised_on < v_today then 'past_date'
        when evidence.total > 0 then 'partial'
        else 'active' end,
      'commitmentId',e.commitment_id,'sequence',e.event_sequence,'termsVersion',e.terms_version,
      'date',e.promised_on,'amount',e.promised_amount::text,'currency',e.currency,
      'attributed',case when coalesce(evidence.invalid,false) then null else trim_scale(coalesce(evidence.total,0))::text end,
      'fulfilledOn',case when e.operation = 'fulfill' and not coalesce(evidence.invalid,false) then evidence.reached_on end
    ) end), '{}'::jsonb) into v_result
  from public.invoices i
  left join public.invoices_view f on f.workspace_id = i.workspace_id and f.id = i.id
  left join lateral (
    select x.* from public.invoice_payment_commitment_events x
    where x.workspace_id = i.workspace_id and x.invoice_id = i.id
    order by x.event_sequence desc limit 1
  ) e on true
  left join lateral (
    select sum(x.attributed_amount) total, max(x.payment_date) reached_on,
      bool_or(p.id is null or p.archived_at is not null
        or coalesce(nullif(lower(btrim(p.status)),''),'completed') not in ('completed','paid')
        or upper(btrim(p.currency)) is distinct from e.currency
        or p.payment_date is distinct from x.payment_date
        or p.created_at is null or p.created_at < e.terms_recorded_at
        or coalesce(p.net_amount,p.amount) is distinct from x.payment_amount) invalid
    from public.invoice_payment_commitment_events x
    left join public.payments p on p.id = x.payment_id and p.workspace_id = x.workspace_id and p.invoice_id = x.invoice_id
    where x.workspace_id = i.workspace_id and x.invoice_id = i.id and x.commitment_id = e.commitment_id
      and x.terms_version = e.terms_version and x.payment_id is not null
  ) evidence on e.event_sequence is not null
  where i.workspace_id = p_workspace_id and i.id = any(p_invoice_ids);
  return v_result;
end $$;

create function public.read_invoice_payment_commitment_history(
  p_workspace_id uuid, p_invoice_id uuid, p_before integer default null
) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
begin
  if not exists (select 1 from public.workspace_members m where m.workspace_id = p_workspace_id
    and m.user_id = auth.uid() and m.role in ('owner','admin'))
    or not exists (select 1 from public.invoices i where i.workspace_id = p_workspace_id and i.id = p_invoice_id)
  then raise exception 'Commitment history access denied' using errcode = '42501'; end if;
  if p_before is not null and p_before <= 0 then
    raise exception 'Invalid history cursor' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'sequence',e.event_sequence,'commitmentId',e.commitment_id,'termsVersion',e.terms_version,
      'operation',e.operation,'actorId',e.actor_id,'occurredAt',e.occurred_at,
      'date',e.promised_on,'amount',e.promised_amount::text,'currency',e.currency,'reason',e.reason,
      'paymentId',e.payment_id,'paymentDate',e.payment_date,'attributed',e.attributed_amount::text
    ) order by e.event_sequence desc),'[]'::jsonb)
    from (
      select * from public.invoice_payment_commitment_events x
      where x.workspace_id = p_workspace_id and x.invoice_id = p_invoice_id
        and (p_before is null or x.event_sequence < p_before)
      order by x.event_sequence desc limit 21
    ) e
  );
end $$;

create function public.manage_invoice_payment_commitment(
  p_workspace_id uuid, p_invoice_id uuid, p_expected_sequence integer, p_operation text, p_input jsonb
) returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_invoice public.invoices%rowtype;
  v_payment public.payments%rowtype;
  v_last public.invoice_payment_commitment_events%rowtype;
  v_next public.invoice_payment_commitment_events%rowtype;
  v_view public.invoices_view%rowtype;
  v_state jsonb;
  v_today date;
  v_scale integer;
  v_reason text;
  v_amount numeric;
  v_date date;
  v_attributed numeric;
begin
  if not exists (select 1 from public.workspace_members m where m.workspace_id = p_workspace_id
    and m.user_id = auth.uid() and m.role in ('owner','admin'))
  then raise exception 'Commitment management access denied' using errcode = '42501'; end if;
  if p_operation is null or p_operation not in ('record','amend','cancel','attribute')
    or jsonb_typeof(p_input) is distinct from 'object'
  then raise exception 'Invalid commitment operation' using errcode = '22023'; end if;

  -- Same invoice lock and order as manual payments: invoice, then payment.
  select * into v_invoice from public.invoices i where i.id = p_invoice_id and i.workspace_id = p_workspace_id for update;
  if not found then raise exception 'Invoice scope denied' using errcode = '42501'; end if;
  select * into v_last from public.invoice_payment_commitment_events e
    where e.workspace_id = p_workspace_id and e.invoice_id = p_invoice_id order by event_sequence desc limit 1;
  if p_expected_sequence is distinct from coalesce(v_last.event_sequence,0)
  then raise exception 'Commitment changed; refresh and retry' using errcode = '40001'; end if;

  select * into v_view from public.invoices_view i where i.id = p_invoice_id and i.workspace_id = p_workspace_id;
  v_state := public.read_invoice_payment_commitments(p_workspace_id,array[p_invoice_id])->p_invoice_id::text;
  if (p_operation = 'record' and v_state->>'state' not in ('none','canceled','fulfilled','fulfilled_late'))
    or (p_operation <> 'record' and v_state->>'state' in ('none','canceled','fulfilled','fulfilled_late'))
    or (p_operation = 'attribute' and v_state->>'state' in ('needs_review','invoice_closed'))
  then raise exception 'Commitment operation is not available in this state' using errcode = '22023'; end if;

  v_next := v_last;
  v_next.workspace_id := p_workspace_id;
  v_next.invoice_id := p_invoice_id;
  v_next.event_sequence := coalesce(v_last.event_sequence,0)+1;
  v_next.actor_id := auth.uid();
  v_next.occurred_at := clock_timestamp();
  v_next.operation := p_operation;
  v_next.payment_id := null;
  v_next.payment_date := null;
  v_next.payment_amount := null;
  v_next.attributed_amount := null;
  v_today := public.invoice_commitment_business_date(p_workspace_id, v_next.occurred_at);
  v_reason := nullif(regexp_replace(coalesce(p_input->>'reason',''), '^[[:space:]]+|[[:space:]]+$', '', 'g'),'');
  if length(v_reason) > 1000 then raise exception 'Reason too long' using errcode = '22023'; end if;
  v_next.reason := v_reason;

  if p_operation in ('record','amend') then
    if (p_input->'confirmed') is distinct from 'true'::jsonb
      or (p_operation = 'amend' and (p_input->'replaceTerms') is distinct from 'true'::jsonb)
    then raise exception 'Confirm the customer reported these terms and how prior evidence is retained' using errcode = '22023'; end if;
    if v_invoice.archived_at is not null or v_view.base_status is null or v_view.base_status::text in ('draft','void')
      or v_view.outstanding is null or v_view.outstanding <= 0 or v_view.outstanding::text in ('NaN','Infinity','-Infinity')
    then raise exception 'An open invoice with outstanding balance is required' using errcode = '22023'; end if;
    v_next.currency := upper(btrim(v_invoice.currency));
    if v_next.currency is null or v_next.currency !~ '^[A-Z]{3}$' then
      raise exception 'Invoice currency unavailable' using errcode = '22023';
    end if;
    v_scale := public.invoice_commitment_currency_scale(v_next.currency);
    if not coalesce((p_input->>'amount') ~ '^[0-9]{1,24}(\.[0-9]{1,4})?$',false)
      or not coalesce((p_input->>'date') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$',false)
    then raise exception 'Enter a valid promised date and amount' using errcode = '22023'; end if;
    v_amount := (p_input->>'amount')::numeric;
    v_date := (p_input->>'date')::date;
    if v_amount <= 0 or v_amount > v_view.outstanding or v_amount <> trunc(v_amount,v_scale)
    then raise exception 'Promised amount exceeds outstanding or invoice currency precision' using errcode = '22023'; end if;
    if v_date < v_today and v_reason is null
    then raise exception 'Give a reason for recording a past promised date' using errcode = '22023'; end if;
    v_next.commitment_id := case when p_operation = 'record' then gen_random_uuid() else v_last.commitment_id end;
    v_next.terms_version := case when p_operation = 'record' then 1 else v_last.terms_version + 1 end;
    v_next.terms_recorded_at := v_next.occurred_at;
    v_next.terms_recorded_on := v_today;
    v_next.promised_on := v_date;
    v_next.promised_amount := trim_scale(v_amount);
  elsif p_operation = 'attribute' then
    select * into v_payment from public.payments p where p.id = (p_input->>'paymentId')::uuid
      and p.workspace_id = p_workspace_id and p.invoice_id = p_invoice_id for update;
    if not found or v_payment.archived_at is not null
      or coalesce(nullif(lower(btrim(v_payment.status)),''),'completed') not in ('completed','paid')
      or upper(btrim(v_payment.currency)) is distinct from v_last.currency
      or v_payment.payment_date is null or v_payment.payment_date < v_last.terms_recorded_on
      or v_payment.payment_date > v_today or v_payment.created_at is null or v_payment.created_at < v_last.terms_recorded_at
      or coalesce(v_payment.net_amount,v_payment.amount,0) <= 0
      or coalesce(v_payment.net_amount,v_payment.amount)::text in ('NaN','Infinity','-Infinity')
      or scale(trim_scale(coalesce(v_payment.net_amount,v_payment.amount))) > public.invoice_commitment_currency_scale(v_last.currency)
    then raise exception 'Payment is not attributable to these terms' using errcode = '22023'; end if;
    if v_payment.payment_date = v_last.terms_recorded_on and v_reason is null
    then raise exception 'Give a reconciliation reason for same-day evidence' using errcode = '22023'; end if;
    if exists (select 1 from public.invoice_payment_commitment_events e where e.payment_id = v_payment.id)
    then raise exception 'Payment is already attributed' using errcode = '22023'; end if;
    v_attributed := coalesce((v_state->>'attributed')::numeric,0);
    v_next.payment_id := v_payment.id;
    v_next.payment_date := v_payment.payment_date;
    v_next.payment_amount := coalesce(v_payment.net_amount,v_payment.amount);
    v_next.attributed_amount := trim_scale(least(v_last.promised_amount-v_attributed,v_next.payment_amount));
    if v_attributed + v_next.attributed_amount >= v_last.promised_amount then v_next.operation := 'fulfill'; end if;
  end if;

  insert into public.invoice_payment_commitment_events select v_next.*;
end $$;

revoke all on function public.invoice_commitment_business_date(uuid,timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.invoice_commitment_currency_scale(text) from public, anon, authenticated, service_role;
revoke all on function public.read_invoice_payment_commitments(uuid,uuid[]) from public, anon, service_role;
revoke all on function public.read_invoice_payment_commitment_history(uuid,uuid,integer) from public, anon, service_role;
revoke all on function public.manage_invoice_payment_commitment(uuid,uuid,integer,text,jsonb) from public, anon, service_role;
grant execute on function public.read_invoice_payment_commitments(uuid,uuid[]),
  public.read_invoice_payment_commitment_history(uuid,uuid,integer),
  public.manage_invoice_payment_commitment(uuid,uuid,integer,text,jsonb) to authenticated;

commit;

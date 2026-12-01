-- Keep private collection text outside invoice rows and all direct API access.
begin;

create table public.invoice_collection_private (
  invoice_id uuid primary key references public.invoices(id) on delete cascade,
  private_note text check (char_length(private_note) <= 2000),
  held boolean not null default false,
  review_date date,
  check (held or review_date is null)
);

create table public.invoice_collection_hold_events (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_id uuid not null,
  held boolean not null,
  reason text not null check (char_length(reason) <= 2000 and reason ~ '[^[:space:]]'),
  review_date date,
  created_at timestamptz not null default clock_timestamp()
);

alter table public.invoice_collection_private enable row level security;
alter table public.invoice_collection_hold_events enable row level security;
revoke all on public.invoice_collection_private, public.invoice_collection_hold_events
  from public, anon, authenticated, service_role;

create function public.invoice_collection_is_held(p_workspace_id uuid, p_invoice_id uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if auth.role() is distinct from 'service_role' and not exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = auth.uid()
  ) then
    raise exception 'Workspace access denied' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.invoices where id = p_invoice_id and workspace_id = p_workspace_id
  ) then
    raise exception 'Invoice unavailable';
  end if;
  return coalesce((select held from public.invoice_collection_private where invoice_id = p_invoice_id), false);
end $$;

create function public.manage_invoice_collection(
  p_workspace_id uuid, p_invoice_id uuid, p_operation text,
  p_text text default null, p_review_date date default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_state public.invoice_collection_private%rowtype;
  v_held boolean;
begin
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = auth.uid() and role in ('owner', 'admin')
  ) then
    raise exception 'Collection management access denied' using errcode = '42501';
  end if;
  if p_operation is null or p_operation not in ('read', 'note', 'hold', 'release') then
    raise exception 'Invalid collection operation';
  end if;
  if p_operation <> 'read' then
    perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text || ':' || p_invoice_id::text, 0));
  end if;
  if not exists (
    select 1 from public.invoices where id = p_invoice_id and workspace_id = p_workspace_id
  ) then
    raise exception 'Invoice unavailable';
  end if;

  if p_operation = 'note' then
    if char_length(p_text) > 2000 then raise exception 'Private note is too long'; end if;
    insert into public.invoice_collection_private(invoice_id, private_note)
      values (p_invoice_id, nullif(btrim(p_text), ''))
      on conflict (invoice_id) do update set private_note = excluded.private_note;
  elsif p_operation in ('hold', 'release') then
    p_text := btrim(p_text);
    if p_text is null or char_length(p_text) > 2000 or p_text !~ '[^[:space:]]' then
      raise exception 'A hold or release reason is required';
    end if;
    v_held := p_operation = 'hold';
    if public.invoice_collection_is_held(p_workspace_id, p_invoice_id) = v_held then
      raise exception 'Collection hold state changed' using errcode = 'P1802';
    end if;
    if not v_held then p_review_date := null; end if;
    insert into public.invoice_collection_private(invoice_id, held, review_date)
      values (p_invoice_id, v_held, p_review_date)
      on conflict (invoice_id) do update set held = excluded.held, review_date = excluded.review_date;
    insert into public.invoice_collection_hold_events(invoice_id, workspace_id, actor_id, held, reason, review_date)
      values (p_invoice_id, p_workspace_id, auth.uid(), v_held, p_text, p_review_date);
  end if;

  select * into v_state from public.invoice_collection_private where invoice_id = p_invoice_id;
  return jsonb_build_object('privateNote', v_state.private_note,
    'held', coalesce(v_state.held, false), 'reviewDate', v_state.review_date);
end $$;

revoke all on function public.invoice_collection_is_held(uuid, uuid) from public, anon;
grant execute on function public.invoice_collection_is_held(uuid, uuid) to authenticated, service_role;
revoke all on function public.manage_invoice_collection(uuid, uuid, text, text, date)
  from public, anon, service_role;
grant execute on function public.manage_invoice_collection(uuid, uuid, text, text, date) to authenticated;

-- Replace the existing claim in place to preserve the admission API and claim keys.
create or replace function public.claim_reminder_delivery(
  p_workspace_id uuid, p_invoice_id uuid, p_rule_id uuid,
  p_scheduled_date date, p_evaluation_date date, p_source text
) returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_evaluation_date date;
  v_scheduled_date date;
  v_due_date date;
  v_final_rule_id uuid;
begin
  -- Inline the same authoritative membership predicate used by the application.
  -- No missing deployed helper or fixture-only helper is required.
  if auth.role() is distinct from 'service_role' and not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = p_workspace_id and wm.user_id = auth.uid()
  ) then
    raise exception 'Workspace access denied';
  end if;
  if p_source = 'auto_cron' and auth.role() is distinct from 'service_role' then
    raise exception 'Automatic claims require service role';
  end if;
  if p_source is null or p_source not in ('manual', 'auto_cron') or p_evaluation_date is null
    or (p_rule_id is not null and p_scheduled_date is null) then
    raise exception 'Invalid reminder delivery claim';
  end if;
  if not exists (select 1 from public.invoices where id = p_invoice_id and workspace_id = p_workspace_id) then
    raise exception 'Invoice does not belong to workspace';
  end if;
  v_evaluation_date := public.workspace_business_date(
    (select s.timezone from public.settings s where s.workspace_id = p_workspace_id)
  );
  if p_evaluation_date <> v_evaluation_date then
    raise exception 'Evaluation date must match workspace current date';
  end if;
  if p_rule_id is not null then
    select i.due_date::date into v_due_date from public.invoices i where i.id = p_invoice_id;
    select case r.trigger_type
      when 'before_due' then v_due_date - r.offset_days::integer
      when 'on_due' then v_due_date
      when 'after_due' then v_due_date + r.offset_days::integer
      else null end into v_scheduled_date
      from public.reminder_rules r where r.id = p_rule_id and r.workspace_id = p_workspace_id;
    if v_scheduled_date is null or p_scheduled_date > v_evaluation_date then
      raise exception 'Scheduled date must match workspace rule occurrence';
    end if;
    if p_scheduled_date is distinct from v_scheduled_date then
      -- Match findFinalAfterDueRule: offset, sort order, creation time, id descending.
      select r.id into v_final_rule_id
        from public.reminder_rules r
        join public.reminder_templates t on t.id = r.template_id and t.workspace_id = r.workspace_id
        where r.workspace_id = p_workspace_id and r.is_enabled = true
          -- isUsableReminderTemplate disables only explicit false; NULL is usable.
          and t.is_enabled is distinct from false and r.trigger_type = 'after_due'
        order by coalesce(r.offset_days, 0) desc, r.sort_order desc nulls last,
          r.created_at desc nulls last, r.id desc limit 1;
      if p_rule_id is distinct from v_final_rule_id
        or p_scheduled_date <= v_scheduled_date
        or (p_scheduled_date - v_scheduled_date) % 7 <> 0
        or p_scheduled_date > v_evaluation_date then
        raise exception 'Scheduled date must match workspace rule occurrence';
      end if;
    end if;
  elsif p_source = 'auto_cron' then
    raise exception 'Automatic delivery requires a rule occurrence';
  end if;
  -- Serialize all senders for an invoice, even across different rule/day keys.
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text || ':' || p_invoice_id::text, 0));
  if public.invoice_collection_is_held(p_workspace_id, p_invoice_id) then
    raise exception 'Collection hold active' using errcode = 'P1801';
  end if;
  if exists (
    select 1 from public.reminder_delivery_claims c
    where c.workspace_id = p_workspace_id and c.invoice_id = p_invoice_id
      and ((c.evaluation_date = p_evaluation_date and (p_source = 'manual' or c.source = 'manual'))
        or (p_rule_id is not null and c.rule_id = p_rule_id and c.scheduled_date = p_scheduled_date))
  ) then return false; end if;
  insert into public.reminder_delivery_claims(workspace_id, invoice_id, rule_id, scheduled_date, evaluation_date, source)
    values (p_workspace_id, p_invoice_id, p_rule_id, p_scheduled_date, p_evaluation_date, p_source);
  return true;
end $$;
revoke all on function public.claim_reminder_delivery(uuid, uuid, uuid, date, date, text) from public, anon;
grant execute on function public.claim_reminder_delivery(uuid, uuid, uuid, date, date, text) to authenticated, service_role;

commit;

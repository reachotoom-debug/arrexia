create table public.cron_job_runs (
  id uuid primary key,
  job text not null check (job in ('reminders', 'billing_lifecycle')),
  started_at timestamptz not null,
  finished_at timestamptz,
  deployment_id varchar(255),
  deployment_host varchar(255),
  request_id varchar(255),
  outcome text not null check (outcome in ('running', 'completed', 'partial', 'failed')),
  counts jsonb check (jsonb_typeof(counts) = 'object'),
  stage_failures text[] not null default '{}'
    check (cardinality(stage_failures) <= 3 and stage_failures <@ array[
      'annual_reminder_enqueue', 'paid_email_recovery', 'trial_lifecycle'
    ]),
  error_reasons text[] not null default '{}'
    check (cardinality(error_reasons) <= 5 and error_reasons <@ array[
      'run_exception', 'stage_failed', 'item_failed', 'delivery_uncertain', 'processing_error'
    ]),
  check ((outcome = 'running') = (finished_at is null))
);

create index cron_job_runs_job_started_at_idx
  on public.cron_job_runs (job, started_at desc);

alter table public.cron_job_runs enable row level security;
revoke all on table public.cron_job_runs from public, anon, authenticated, service_role;
grant select, insert, update on table public.cron_job_runs to service_role;

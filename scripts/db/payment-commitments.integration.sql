-- Run only from the disposable PostgreSQL 17 test runner.
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',false);
do $test$
declare
  w uuid := '20000000-0000-0000-0000-000000000001';
  i uuid := '30000000-0000-0000-0000-000000000001';
  foreign_i uuid := '30000000-0000-0000-0000-000000000002';
  s jsonb;
begin
  s := public.read_invoice_payment_commitments(w,array[i]);
  assert s->i::text->>'state' = 'none';
  begin
    perform public.read_invoice_payment_commitments(w,array[foreign_i]);
    raise exception 'Allowed cross-workspace invoice read';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.manage_invoice_payment_commitment(w,i,0,'record','{"confirmed":true,"date":"2099-01-01","amount":"100.0001"}');
    raise exception 'Accepted excess currency precision';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.manage_invoice_payment_commitment(w,i,0,'record','{"confirmed":true,"date":"2099-01-01","amount":"100.001"}');
    raise exception 'Accepted amount above outstanding';
  exception when invalid_parameter_value then null;
  end;
  perform public.manage_invoice_payment_commitment(w,i,0,'record','{"confirmed":true,"date":"2099-01-01","amount":"59.001"}');
  s := public.read_invoice_payment_commitments(w,array[i])->i::text;
  assert s->>'state' = 'active' and s->>'amount' = '59.001' and s->>'termsVersion' = '1';
  begin
    perform public.manage_invoice_payment_commitment(w,i,0,'cancel','{}');
    raise exception 'Accepted stale sequence';
  exception when serialization_failure then null;
  end;
  perform public.manage_invoice_payment_commitment(w,i,1,'cancel','{}');
  assert (public.read_invoice_payment_commitments(w,array[i])->i::text->>'state') = 'canceled';
end
$test$;

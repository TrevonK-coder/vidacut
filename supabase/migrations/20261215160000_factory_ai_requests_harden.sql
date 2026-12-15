-- Factory AI requests: tighten what a signed-in team member can write (review of 15 Dec 2026).
-- NOT applied yet: waits for Trev's yes. Safe to apply before or after the Vidacut queue goes live; the page only
-- ever inserts (step, input) and updates status to 'cancelled', which still work.
--
-- 1. Only step and input can be written on insert, so nobody can backdate created_at to jump the queue or fill in
--    answered_at, note or picked_up_at themselves. Updates (cancel, and admin handling) can't rewrite the request
--    itself (step, input, created_at, requested_by).
-- 2. At most 5 open requests (waiting or working) per person, checked row by row so one big insert can't get past it.
-- 3. The wait estimate counts only requests from the last 24 hours as "ahead", so a request nobody ever picked up
--    doesn't make every later wait look longer.
-- 4. Signed-in users lose TRUNCATE, REFERENCES and TRIGGER on the table (left over from the default grants; the
--    page never needs them).
-- The factory's pickup uses the server-side secret key (service_role), which none of this touches.

revoke insert, update, truncate, references, trigger on table public.factory_ai_requests from authenticated;
grant insert (step, input) on table public.factory_ai_requests to authenticated;
grant update (status, picked_up_by, picked_up_at, answer, answered_at, note) on table public.factory_ai_requests to authenticated;

create or replace function public.factory_ai_requests_open_limit()
returns trigger
language plpgsql volatile security definer set search_path to ''
as $$
begin
  if (select count(*) from public.factory_ai_requests r
       where r.requested_by = new.requested_by and r.status in ('waiting', 'working')) >= 5 then
    raise exception 'You already have 5 requests waiting for the factory. Wait for one, or stop one, first.'
      using errcode = 'P0001', hint = 'factory_ai_open_limit';
  end if;
  return new;
end;
$$;
revoke all on function public.factory_ai_requests_open_limit() from public, anon, authenticated;

drop trigger if exists factory_ai_requests_open_limit on public.factory_ai_requests;
create trigger factory_ai_requests_open_limit
  before insert on public.factory_ai_requests
  for each row when (current_user = 'authenticated')
  execute function public.factory_ai_requests_open_limit();

create or replace function public.factory_ai_queue_stats(asked_at timestamptz)
returns table (ahead integer, typical_minutes numeric, recent_answers integer)
language sql stable security definer set search_path to ''
as $$
  select
    (select count(*)::int from public.factory_ai_requests r
      where r.status in ('waiting', 'working') and r.created_at < asked_at
        and r.created_at > asked_at - interval '24 hours'),
    (select round(percentile_cont(0.5) within group (order by extract(epoch from (r.answered_at - r.created_at)) / 60)::numeric, 1)
       from (select created_at, answered_at from public.factory_ai_requests
              where status = 'answered' and answered_at is not null order by answered_at desc limit 20) r),
    (select count(*)::int from (select 1 from public.factory_ai_requests
              where status = 'answered' order by answered_at desc limit 20) x)
  where (select public.ts_role()) is not null;
$$;
revoke all on function public.factory_ai_queue_stats(timestamptz) from public, anon;
grant execute on function public.factory_ai_queue_stats(timestamptz) to authenticated;

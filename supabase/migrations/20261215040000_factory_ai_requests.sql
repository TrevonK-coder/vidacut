-- Factory AI requests: Vidacut's Script & Brief asks the Content Factory (Trev's Claude or Avoni) to write a step
-- of pre-production (hook, script, shot list, treatment). Vidacut writes a waiting row; the factory's pickup claims
-- it, answers with JSON in the shape the row's instructions ask for, and Vidacut fills the step when it sees the answer.
-- Applied 15 Dec 2026 on Trev's yes. The pickup itself lives on the factory side (see the spec in the project files).

create table public.factory_ai_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  -- the TrendSync team member who asked (team.id); set by the database, not the page
  requested_by text not null default public.ts_member_id(),
  step text not null check (step in ('hook', 'script', 'shots', 'treatment')),
  -- everything the factory needs: instructions (the rules and the JSON shape to reply in), prompt (the plan so far),
  -- and the plan itself as fields (brief, kit, format, length, page, hook, scenes, trendId, jobId)
  input jsonb not null check (jsonb_typeof(input) = 'object' and pg_column_size(input) <= 64000),
  status text not null default 'waiting' check (status in ('waiting', 'working', 'answered', 'failed', 'cancelled')),
  picked_up_by text check (picked_up_by is null or char_length(picked_up_by) <= 40),   -- 'claude' | 'avoni'
  picked_up_at timestamptz,
  answer jsonb check (answer is null or (jsonb_typeof(answer) = 'object' and pg_column_size(answer) <= 64000)),
  answered_at timestamptz,
  note text check (note is null or char_length(note) <= 500)  -- why it failed, or a word from the factory
);

comment on table public.factory_ai_requests is 'Vidacut Script & Brief steps waiting for the Content Factory (Claude or Avoni) to write them.';

create index factory_ai_requests_waiting_idx on public.factory_ai_requests (created_at) where status in ('waiting', 'working');
create index factory_ai_requests_answered_idx on public.factory_ai_requests (answered_at desc) where status = 'answered';
create index factory_ai_requests_mine_idx on public.factory_ai_requests (requested_by, created_at desc);

alter table public.factory_ai_requests enable row level security;
revoke all on table public.factory_ai_requests from anon, public;
grant select, insert, delete on table public.factory_ai_requests to authenticated;
grant update on table public.factory_ai_requests to authenticated;

-- Team members ask and read their own requests; admins (Trev) see and handle all of them.
-- The factory's pickup uses the secret key on the server, which skips these rules.
create policy far_insert on public.factory_ai_requests for insert to authenticated
  with check ((select public.ts_role()) is not null and requested_by = (select public.ts_member_id())
              and status = 'waiting' and answer is null and picked_up_by is null);
create policy far_read on public.factory_ai_requests for select to authenticated
  using (requested_by = (select public.ts_member_id()) or (select public.ts_role()) = 'admin');
-- The person who asked can stop a request that hasn't been answered.
create policy far_cancel on public.factory_ai_requests for update to authenticated
  using (requested_by = (select public.ts_member_id()) and status in ('waiting', 'working'))
  with check (requested_by = (select public.ts_member_id()) and status = 'cancelled' and answer is null);
create policy far_admin on public.factory_ai_requests for all to authenticated
  using ((select public.ts_role()) = 'admin') with check ((select public.ts_role()) = 'admin');
create policy far_delete_own on public.factory_ai_requests for delete to authenticated
  using (requested_by = (select public.ts_member_id()) and status in ('waiting', 'cancelled', 'failed'));

-- For the wait estimate: how many requests are ahead of a given one, and how long recent answers took.
-- Counts only; no one sees other people's requests through it.
create or replace function public.factory_ai_queue_stats(asked_at timestamptz)
returns table (ahead integer, typical_minutes numeric, recent_answers integer)
language sql stable security definer set search_path to ''
as $$
  select
    (select count(*)::int from public.factory_ai_requests r
      where r.status in ('waiting', 'working') and r.created_at < asked_at),
    (select round(percentile_cont(0.5) within group (order by extract(epoch from (r.answered_at - r.created_at)) / 60)::numeric, 1)
       from (select created_at, answered_at from public.factory_ai_requests
              where status = 'answered' and answered_at is not null order by answered_at desc limit 20) r),
    (select count(*)::int from (select 1 from public.factory_ai_requests
              where status = 'answered' order by answered_at desc limit 20) x)
  where (select public.ts_role()) is not null;
$$;
revoke all on function public.factory_ai_queue_stats(timestamptz) from public, anon;
grant execute on function public.factory_ai_queue_stats(timestamptz) to authenticated;

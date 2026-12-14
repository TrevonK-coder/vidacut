-- Vidacut cloud saving: each signed-in Glad To Build account keeps its own timeline edits.
-- Only the edit is stored (clips' in/out points, text, music settings, end card). Video files stay on the device.
-- Nobody else can read or change a person's edits, and signed-out visitors can't reach the table at all.

create table public.vidacut_projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- 'job:<factory job id>' for a factory reel, 'edit:<project id>' for anything else
  slot text not null check (char_length(slot) between 1 and 120),
  name text not null default 'Untitled edit' check (char_length(name) <= 200),
  project jsonb not null check (jsonb_typeof(project) = 'object' and pg_column_size(project) <= 512000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, slot)
);

comment on table public.vidacut_projects is 'Vidacut timeline edits, one row per person per edit. Edit data only, no media.';

-- (owner_id, slot) is already indexed by the unique constraint; this one serves "my edits, newest first".
create index vidacut_projects_owner_updated_idx on public.vidacut_projects (owner_id, updated_at desc);

alter table public.vidacut_projects enable row level security;

revoke all on table public.vidacut_projects from anon, public;
grant select, insert, update, delete on table public.vidacut_projects to authenticated;

create policy vidacut_projects_select on public.vidacut_projects
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy vidacut_projects_insert on public.vidacut_projects
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy vidacut_projects_update on public.vidacut_projects
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy vidacut_projects_delete on public.vidacut_projects
  for delete to authenticated using ((select auth.uid()) = owner_id);

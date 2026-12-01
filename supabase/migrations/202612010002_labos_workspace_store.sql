create table if not exists public.labos_workspace (
  id boolean primary key default true check (id = true),
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
alter table public.labos_workspace enable row level security;
revoke all on public.labos_workspace from anon;
grant select, insert, update on public.labos_workspace to authenticated;
drop policy if exists "lab admin workspace access" on public.labos_workspace;
create policy "lab admin workspace access"
  on public.labos_workspace for all to authenticated
  using (public.is_lab_admin())
  with check (public.is_lab_admin());

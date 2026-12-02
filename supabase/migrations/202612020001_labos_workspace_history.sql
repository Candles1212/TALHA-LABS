-- Automatic version history for the LabOS workspace.
-- Keeps earlier copies of the workspace on the database side, so an accidental
-- delete, reset or bad save can be undone from LabOS > Settings & Backup.

create table if not exists public.labos_workspace_history (
  id bigint generated always as identity primary key,
  saved_at timestamptz not null default now(),
  saved_by uuid references auth.users(id) on delete set null,
  patient_count integer not null default 0,
  order_count integer not null default 0,
  payload jsonb not null
);

create index if not exists labos_workspace_history_saved_idx
  on public.labos_workspace_history (saved_at desc);

alter table public.labos_workspace_history enable row level security;

-- The approved admin can only READ history. Nobody can insert, edit or delete it
-- from the website; only the trigger below writes to it.
revoke all on public.labos_workspace_history from anon, authenticated;
grant select on public.labos_workspace_history to authenticated;

drop policy if exists "lab admin reads history" on public.labos_workspace_history;
create policy "lab admin reads history"
  on public.labos_workspace_history for select to authenticated
  using (public.is_lab_admin());

create or replace function public.snapshot_labos_workspace()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  old_patients integer;
  old_orders integer;
  new_patients integer;
  new_orders integer;
begin
  old_patients := case when jsonb_typeof(old.payload -> 'patients') = 'array' then jsonb_array_length(old.payload -> 'patients') else 0 end;
  old_orders   := case when jsonb_typeof(old.payload -> 'orders')   = 'array' then jsonb_array_length(old.payload -> 'orders')   else 0 end;
  new_patients := case when jsonb_typeof(new.payload -> 'patients') = 'array' then jsonb_array_length(new.payload -> 'patients') else 0 end;
  new_orders   := case when jsonb_typeof(new.payload -> 'orders')   = 'array' then jsonb_array_length(new.payload -> 'orders')   else 0 end;

  -- Save the previous version when records were removed, or at most once every 15 minutes.
  if old.payload is distinct from new.payload and (old_patients > 0 or old_orders > 0) then
    if new_patients < old_patients
       or new_orders < old_orders
       or not exists (
         select 1 from public.labos_workspace_history
         where saved_at > now() - interval '15 minutes'
       ) then
      insert into public.labos_workspace_history (saved_by, patient_count, order_count, payload)
      values (old.updated_by, old_patients, old_orders, old.payload);

      -- Keep the newest 100 versions.
      delete from public.labos_workspace_history
      where id in (
        select id from public.labos_workspace_history
        order by saved_at desc, id desc
        offset 100
      );
    end if;
  end if;
  return new;
end;
$function$;

revoke all on function public.snapshot_labos_workspace() from public, anon, authenticated;

drop trigger if exists labos_workspace_snapshot on public.labos_workspace;
create trigger labos_workspace_snapshot
before update on public.labos_workspace
for each row execute function public.snapshot_labos_workspace();

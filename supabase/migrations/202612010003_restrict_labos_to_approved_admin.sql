-- Restrict Supabase Auth provisioning to the single approved TALHA LABS administrator.
create or replace function public.guard_labos_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if lower(coalesce(new.email, '')) <> 'ahmedcottage@gmail.com' then
    raise exception 'This LabOS project is restricted to its approved administrator.';
  end if;
  new.raw_app_meta_data := coalesce(new.raw_app_meta_data, '{}'::jsonb)
    || jsonb_build_object('lab_role', 'admin');
  return new;
end;
$function$;

create or replace function public.register_labos_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if lower(coalesce(new.email, '')) = 'ahmedcottage@gmail.com' then
    insert into public.lab_admins(user_id) values (new.id)
    on conflict (user_id) do nothing;
  end if;
  return new;
end;
$function$;

revoke all on function public.guard_labos_signup() from public, anon, authenticated;
revoke all on function public.register_labos_admin() from public, anon, authenticated;

drop trigger if exists labos_guard_signup on auth.users;
create trigger labos_guard_signup
before insert on auth.users
for each row execute function public.guard_labos_signup();

drop trigger if exists labos_register_admin on auth.users;
create trigger labos_register_admin
after insert on auth.users
for each row execute function public.register_labos_admin();

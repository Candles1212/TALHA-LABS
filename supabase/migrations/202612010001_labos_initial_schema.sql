-- TALHA LABS LabOS initial schema (review before applying)
-- Apply only to a dedicated development Supabase project after owner approval.
create extension if not exists pgcrypto;

create table if not exists public.lab_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_lab_admin()
returns boolean language sql stable security invoker set search_path = ''
as $func$
  select coalesce((select auth.jwt() -> 'app_metadata' ->> 'lab_role') = 'admin', false)
$func$;

create table if not exists public.lab_settings (
  id uuid primary key default gen_random_uuid(),
  lab_name text not null default 'TALHA LABS Clinical Laboratory',
  phone text,
  address text,
  report_settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create table if not exists public.patients (
  id uuid primary key default gen_random_uuid(),
  patient_number text not null unique,
  full_name text not null,
  phone text,
  age_years integer check (age_years between 0 and 120),
  gender text,
  referring_doctor text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  sort_order integer not null default 0,
  active boolean not null default true
);
create table if not exists public.tests (
  id uuid primary key default gen_random_uuid(),
  department_id uuid references public.departments(id),
  test_code text unique,
  name text not null,
  unit text,
  reference_range text,
  default_price numeric(12,2) not null default 0 check (default_price >= 0),
  fixed_comment text,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists public.rate_lists (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  is_default boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.rate_list_prices (
  rate_list_id uuid not null references public.rate_lists(id) on delete cascade,
  test_id uuid not null references public.tests(id) on delete cascade,
  price numeric(12,2) not null check (price >= 0),
  primary key (rate_list_id, test_id)
);
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique,
  patient_id uuid not null references public.patients(id),
  rate_list_id uuid references public.rate_lists(id),
  ordered_at timestamptz not null default now(),
  subtotal numeric(12,2) not null default 0,
  additional_charges numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  paid numeric(12,2) not null default 0,
  status text not null default 'registered' check (status in ('registered','sample_collected','processing','result_draft','verified','published','cancelled')),
  created_at timestamptz not null default now()
);
create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  test_id uuid references public.tests(id),
  test_name_snapshot text not null,
  department_snapshot text,
  unit_snapshot text,
  reference_range_snapshot text,
  fixed_comment_snapshot text,
  price numeric(12,2) not null default 0,
  sort_order integer not null default 0
);
create table if not exists public.results (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null unique references public.order_items(id) on delete cascade,
  result_value text,
  result_flag text,
  result_comment text,
  status text not null default 'draft' check (status in ('draft','submitted','verified','rejected')),
  entered_by uuid references auth.users(id),
  verified_by uuid references auth.users(id),
  entered_at timestamptz,
  verified_at timestamptz
);
create table if not exists public.report_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  settings jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id),
  version integer not null default 1,
  template_id uuid references public.report_templates(id),
  storage_path text,
  status text not null default 'draft' check (status in ('draft','verified','published','superseded')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique(order_id, version)
);
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id),
  amount numeric(12,2) not null check (amount > 0),
  method text,
  reference text,
  received_at timestamptz not null default now()
);
create table if not exists public.lab_audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id),
  action text not null,
  entity_type text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists patients_name_idx on public.patients using gin (to_tsvector('simple', full_name));
create index if not exists orders_patient_date_idx on public.orders(patient_id, ordered_at desc);
create index if not exists order_items_order_idx on public.order_items(order_id);
create index if not exists audit_created_idx on public.lab_audit_log(created_at desc);

alter table public.lab_admins enable row level security;
alter table public.lab_settings enable row level security;
alter table public.patients enable row level security;
alter table public.departments enable row level security;
alter table public.tests enable row level security;
alter table public.rate_lists enable row level security;
alter table public.rate_list_prices enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.results enable row level security;
alter table public.report_templates enable row level security;
alter table public.reports enable row level security;
alter table public.payments enable row level security;
alter table public.lab_audit_log enable row level security;

-- lab_admins is bootstrap-managed by a trusted server/admin operation; an admin can only read their own row.
drop policy if exists "lab admin full access" on public.lab_admins;
create policy "admin can read own allow-list row" on public.lab_admins for select to authenticated using (user_id = (select auth.uid()));

-- All other records are restricted to the trusted app_metadata admin claim.
do $$
declare t text;
begin
  foreach t in array array['lab_settings','patients','departments','tests','rate_lists','rate_list_prices','orders','order_items','results','report_templates','reports','payments','lab_audit_log']
  loop
    execute format('drop policy if exists "lab admin full access" on public.%I', t);
    execute format('create policy "lab admin full access" on public.%I for all to authenticated using (public.is_lab_admin()) with check (public.is_lab_admin())', t);
  end loop;
end $$;

revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

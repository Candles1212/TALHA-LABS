-- Logged-in and public roles do not need TRUNCATE, REFERENCES or TRIGGER on any LabOS table.
-- TRUNCATE bypasses row-level security and row triggers, so it could wipe data without a history copy.
do $$
declare t text;
begin
  for t in
    select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('revoke truncate, references, trigger on public.%I from anon, authenticated', t);
  end loop;
end $$;

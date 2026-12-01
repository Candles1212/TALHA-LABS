-- Supporting indexes for foreign-key lookups and audit history.
create index if not exists lab_audit_log_actor_id_idx on public.lab_audit_log(actor_id);
create index if not exists order_items_test_id_idx on public.order_items(test_id);
create index if not exists orders_rate_list_id_idx on public.orders(rate_list_id);
create index if not exists payments_order_id_idx on public.payments(order_id);
create index if not exists rate_list_prices_test_id_idx on public.rate_list_prices(test_id);
create index if not exists reports_template_id_idx on public.reports(template_id);
create index if not exists results_entered_by_idx on public.results(entered_by);
create index if not exists results_verified_by_idx on public.results(verified_by);
create index if not exists tests_department_id_idx on public.tests(department_id);

-- The final access rules. Every table has row-level security, so an API role reads a row
-- only through a policy. Supabase grants new objects to the API roles by default, so
-- everything is revoked first and only what is named here is reachable.
do $$
declare relation regclass;
begin
    for relation in
        select c.oid from pg_class as c
        where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace)
            and c.relkind = 'r'
    loop
        execute format('alter table %s enable row level security', relation);
    end loop;
end;
$$;
revoke all on all tables in schema public, private from public, anon, authenticated, service_role;
revoke all on all routines in schema public, private
from public, anon, authenticated, service_role;
grant usage on schema private to authenticated;

-- The public schema is the application API: every function in it is an entry point that
-- checks its caller.
grant execute on all functions in schema public to authenticated;

-- Private functions a signed-in caller reaches: the definer implementation of an entry
-- point, which has the entry point's name, and the helpers that policies, invoker views and
-- invoker functions evaluate as the caller. Helper names are unique, so a name identifies
-- one signature.
do $$
declare
    helpers constant text[] := array[
        'is_administrator', 'caller_company_id', 'require_administrator', 'require_account',
        'current_owned_assignments', 'latest_inventory_capture_references',
        'validate_page_bounds', 'validate_selection', 'within_utc_days', 'utc_text',
        'jsonb_text_values', 'unit_row_table', 'workspace_areas', 'known_skus',
        'transaction_filter', 'matches_fee_status', 'matches_transaction', 'filtered_finances_amounts'
    ];
    granted_helpers integer := 0;
    target record;
begin
    for target in
        select p.oid::regprocedure as signature, p.proname = any(helpers) as helper
        from pg_proc as p
        where p.pronamespace = 'private'::regnamespace and (
            p.proname = any(helpers) or exists (
                select 1 from pg_proc as entry
                where entry.pronamespace = 'public'::regnamespace and entry.proname = p.proname
            )
        )
    loop
        execute format('grant execute on function %s to authenticated', target.signature);
        granted_helpers := granted_helpers + target.helper::integer;
    end loop;
    if granted_helpers <> cardinality(helpers) then
        raise exception 'The private helper allowlist names % functions but % exist',
            cardinality(helpers), granted_helpers;
    end if;
end;
$$;

-- Rows are filtered by each table's policy. Views are invoker views over these tables.
grant select on
public.app_accounts,
public.companies,
public.assignment_keys,
public.assignment_versions,
public.sku_fee_periods,
public.company_skus,
public.company_payout_reports,
public.latest_company_payout_reports,
public.latest_inventory_captures,
public.latest_inventory_items,
public.current_ad_invoices,
public.current_ad_invoice_lines,
public.current_storage_rows,
public.current_aged_storage_rows,
public.current_removal_order_rows
to authenticated;
grant select on
private.current_sku_assignments,
private.finances_amount_details,
private.finances_amount_records,
private.source_units,
private.source_unit_versions,
private.source_preprocess_batches,
private.source_batch_units,
private.finances_transactions,
private.finances_amounts,
private.ad_invoices,
private.ad_invoice_lines,
private.storage_rows,
private.aged_storage_rows,
private.removal_order_rows,
private.inventory_ledger_rows,
private.reference_products,
private.inventory_items
to authenticated;

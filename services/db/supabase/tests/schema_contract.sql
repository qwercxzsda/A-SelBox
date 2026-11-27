-- Schema checks complement the publication, RLS and archive integration tests.
do $$
begin
    if not exists (
        select 1 from pg_proc where oid = to_regprocedure('public.source_import_times()')
        and proargnames = array['source', 'amazon_scope', 'downloaded_at', 'asked_until']
        and proallargtypes = array['text'::regtype, 'text'::regtype,
            'timestamptz'::regtype, 'timestamptz'::regtype]::oid[] and proretset
    ) then raise exception 'Invalid import times row contract'; end if;
    if not exists (select 1 from information_schema.columns where table_schema = 'public'
        and table_name = 'latest_company_payout_reports' and column_name = 'has_earlier_version'
        and data_type = 'boolean') then raise exception 'Missing payout history flag'; end if;
    if (select array_agg(name[1] order by name[1]) from pg_constraint c
        cross join lateral regexp_matches(pg_get_constraintdef(c.oid), '''([a-z]+)''', 'g') name
        where c.contypid = 'public.access_role'::regtype
    ) is distinct from array['administrator','member','unassigned'] then
        raise exception 'Application roles must use the canonical access names';
    end if;
    if exists (
        select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
        where n.nspname in ('public','private') and t.typtype = 'e'
    ) then raise exception 'Closed vocabularies must be text domains, not enum types'; end if;
    -- Version 7, an RFC variant, and no constant digit among the 62 random bits: every hex
    -- position after the variant takes many values, and the variant digit takes more than one.
    if exists (
        with generated as (
            select replace(private.uuid7()::text, '-', '') as hex from generate_series(1, 2000)
        )
        select 1 from generated
        cross join (select 13 union all select generate_series(17, 32)) as positions(position)
        group by position
        having case position
            when 13 then count(distinct substr(hex, position, 1)) <> 1 or min(substr(hex, 13, 1)) <> '7'
            when 17 then count(distinct substr(hex, position, 1)) < 2
                or bool_or(substr(hex, 17, 1) not in ('8', '9', 'a', 'b'))
            else count(distinct substr(hex, position, 1)) < 8
        end
    ) or exists (
        select 1 from generate_series(1, 100) where private.uuid7()::public.local_uuid is null
    ) then
        raise exception 'private.uuid7() must be a version 7 UUID with 62 random bits';
    end if;
    if to_regclass('private.currencies') is not null
        or private.currency_decimals('JPY') <> 0 or private.currency_decimals('USD') <> 2
        or private.currency_decimals('XXX') is not null then
        raise exception 'Currencies are constants of one immutable function';
    end if;
    if (select array_agg(conrelid::regclass::text order by conrelid::regclass::text)
        from pg_constraint where contype = 'f' and confrelid = 'public.companies'::regclass
    ) is distinct from array['app_accounts','assignment_versions','company_payout_reports',
        'private.payout_report_refresh_state'] then
        raise exception 'Company deletion reasons must cover every company foreign key';
    end if;
    if not has_function_privilege('authenticated','public.delete_company(uuid)','EXECUTE')
        or has_function_privilege('anon','public.delete_company(uuid)','EXECUTE')
        or has_function_privilege('service_role','public.delete_company(uuid)','EXECUTE') then
        raise exception 'Company deletion requires an authenticated, administrator-gated RPC';
    end if;
    if exists (
        select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public','private') and c.relkind = 'r' and not c.relrowsecurity
    ) then raise exception 'All application tables require row level security'; end if;
    if exists (
        select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public','private') and c.relkind = 'v'
          and not coalesce(c.reloptions @> array['security_invoker=true'],false)
    ) then raise exception 'All financial views must preserve invoker security'; end if;
    if exists (
        select 1 from information_schema.columns where table_schema = 'private'
          and table_name in ('finances_amounts','ad_invoice_lines','storage_rows','aged_storage_rows','removal_order_rows')
          and column_name in ('company_id','fee_rate_percent','company_amount','elaborated_quantity')
    ) then raise exception 'Ownership or fee amounts must not be stored in source facts'; end if;
    if exists (
        select 1 from information_schema.columns where table_schema = 'private'
          and table_name in ('finances_amounts','ad_invoice_lines','storage_rows','aged_storage_rows','removal_order_rows')
          and column_name = 'amount' and is_nullable <> 'NO'
    ) then raise exception 'Published source facts require quantified amounts'; end if;
    if to_regclass('private.source_unit_versions') is null then
        raise exception 'Reference versions are required';
    end if;
    if exists (
        select 1 from unnest(array[
            'public.financial_review_months(integer)',
            'public.financial_outcome_page(text,date,text,text[],text[],integer,bigint)',
            'public.source_import_times()',
            'public.financial_document_charges(uuid,uuid)'
        ]) as api(signature)
        where to_regprocedure(api.signature) is null
           or not has_function_privilege('authenticated', api.signature, 'EXECUTE')
           or has_function_privilege('anon', api.signature, 'EXECUTE')
    ) or exists (
        select 1 from unnest(array[
            'private.financial_review_months(integer)',
            'private.financial_outcome_page(text,date,text,text[],text[],integer,bigint)',
            'private.source_import_times()',
            'private.financial_document_charges(uuid,uuid)'
        ]) as reader(signature)
        left join pg_proc p on p.oid = to_regprocedure(reader.signature)
        where not coalesce(p.prosecdef, false)
           or pg_get_functiondef(p.oid) not like '%private.require_administrator()%'
    ) or has_function_privilege('authenticated', 'private.monthly_outcomes(date,date)', 'EXECUTE') then
        raise exception 'Financial review must be read through its administrator-gated RPCs';
    end if;
    if pg_get_functiondef(
        'private.financial_outcome_page(text,date,text,text[],text[],integer,bigint)'::regprocedure
    ) not like '%private.difference_reason%private.selbox_group%' then
        raise exception 'Financial review pages must reject reason and group codes the database does not define';
    end if;
    if (select count(*) from information_schema.columns
        where table_schema = 'private' and table_name = 'storage_rows'
          and column_name in ('average_quantity_on_hand','product_size_tier','estimated_total_item_volume',
              'volume_units','storage_rate','base_rate','utilization_surcharge_rate',
              'storage_utilization_ratio','est_vol_for_sus','est_base_msf','est_sus')) <> 11
        or not exists (
            select 1 from pg_constraint where conrelid = 'private.storage_rows'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%(storage_rate IS NULL) = (base_rate IS NOT NULL)%'
        ) or not exists (
            select 1 from pg_constraint where conrelid = 'private.storage_rows'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%est_base_msf%+%est_sus%-%fee_amount%'
        ) then
        raise exception 'Monthly storage rows must keep Amazon''s quantity, volume, one rate form and fee split';
    end if;
    if not exists (
        select 1 from pg_constraint where conrelid = 'private.removal_order_rows'::regclass and contype = 'c'
          and pg_get_constraintdef(oid) like '%Disposal%disposed_quantity IS NOT NULL%shipped_quantity IS NULL%'
    ) then
        raise exception 'Removal order rows must state the quantity of their order type';
    end if;
    if has_schema_privilege('anon','private','USAGE')
        or has_table_privilege('authenticated','public.assignment_keys','INSERT,UPDATE,DELETE')
        or has_table_privilege('authenticated','public.companies','INSERT,UPDATE,DELETE')
        or has_table_privilege('authenticated','public.assignment_versions','INSERT,UPDATE,DELETE')
        or has_function_privilege('authenticated',
            'private.write_assignment_version(text,text,text,text,uuid,uuid,text,text,jsonb)','EXECUTE')
        or has_function_privilege('authenticated',
            'private.publish_company_payout_report(uuid,date,text,text)','EXECUTE')
        or has_function_privilege('authenticated','private.payout_report_inputs(uuid,date,boolean,text,text)','EXECUTE')
        or has_function_privilege('authenticated','private.write_payout_reports(uuid,date,boolean,text,text)','EXECUTE')
        or has_function_privilege('authenticated','private.payout_finances_coverage(date,text)','EXECUTE')
        or has_function_privilege('authenticated','private.generate_company_payout_reports(uuid,date)','EXECUTE')
        or has_function_privilege('authenticated','private.refresh_company_payout_reports(integer)','EXECUTE')
        or has_table_privilege('authenticated','private.payout_report_refresh_state','SELECT')
        or has_table_privilege('authenticated','private.source_acquisitions','SELECT') then
        raise exception 'Private source evidence and administrative writes must not be exposed';
    end if;
    if to_regprocedure('public.generate_company_payout_reports(uuid,date)') is not null then
        raise exception 'Monthly payouts must not have a manual generation API';
    end if;
    if has_column_privilege('authenticated','public.app_accounts','access_role','INSERT')
        or has_column_privilege('authenticated','public.app_accounts','access_role','UPDATE')
        or has_any_column_privilege('authenticated','public.app_accounts','INSERT,UPDATE')
        or has_table_privilege('authenticated','public.app_accounts','DELETE')
        or has_function_privilege('authenticated','private.set_administrator_access(uuid,boolean)','EXECUTE')
        or has_function_privilege('service_role','private.set_administrator_access(uuid,boolean)','EXECUTE') then
        raise exception 'Application access management must not promote roles or move Auth identities';
    end if;
    if exists (
        select 1 from information_schema.columns
        where table_schema in ('public','private') and column_name = 'marketplace_name'
          and (udt_schema <> 'pg_catalog' or udt_name <> 'text')
    ) then
        raise exception 'Every marketplace name projection must retain native text';
    end if;
    if to_regclass('public.assignment_status') is not null
        or not has_function_privilege('authenticated','public.reference_assignments()','EXECUTE')
        or has_function_privilege('anon','public.reference_assignments()','EXECUTE')
        or has_table_privilege('authenticated','private.assignment_candidates','SELECT')
        or has_table_privilege('authenticated','private.reference_charges','SELECT') then
        raise exception 'Assignments must be read only through the caller-bound reference_assignments RPC';
    end if;
    if exists (
        select 1 from unnest(array['current_ad_invoices','current_ad_invoice_lines','current_storage_rows',
            'current_aged_storage_rows','current_removal_order_rows']) as raw(name)
        left join pg_class c on c.relname = raw.name and c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
        where c.oid is null
           or not has_table_privilege('authenticated', c.oid, 'SELECT')
           or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
           or has_table_privilege('anon', c.oid, 'SELECT')
           or pg_get_viewdef(c.oid) not like '%private.is_administrator()%'
    ) then
        raise exception 'Raw data views must be administrator-gated reads for signed-in accounts only';
    end if;
    -- An inlined SQL function gives its text result the collation of its arguments. The
    -- document key takes "C" from the route vocabulary, so both callers name the database's
    -- collation; otherwise the index on source_units.unit_key cannot serve the comparison.
    if exists (
        select 1 from unnest(array[
            'private.reference_rows(uuid[],date,date,text,text[],text[],text[],boolean)',
            'private.payout_report_inputs(uuid,date,boolean,text,text)'
        ]) as caller(signature)
        where to_regprocedure(caller.signature) is null
            or pg_get_functiondef(to_regprocedure(caller.signature))
            !~ 'private\.document_unit_key\([^)]*\)\s+collate "default"'
    ) then
        raise exception 'The document unit key must be compared under the default collation';
    end if;
    -- A signed-in caller reaches a private function only as the definer implementation of a
    -- public entry point of the same name, or as one of the helpers that policies, invoker
    -- views and invoker functions evaluate.
    if exists (
        select 1 from pg_proc p
        where p.pronamespace = 'private'::regnamespace
          and has_function_privilege('authenticated', p.oid, 'EXECUTE')
          and not exists (
              select 1 from pg_proc entry
              where entry.pronamespace = 'public'::regnamespace and entry.proname = p.proname
          )
          and p.proname <> all(array[
              'is_administrator', 'caller_company_id', 'require_administrator',
              'require_account', 'current_owned_assignments',
              'latest_inventory_capture_references', 'validate_page_bounds',
              'validate_selection', 'within_utc_days', 'utc_text',
              'jsonb_text_values', 'unit_row_table', 'workspace_areas', 'known_skus',
              'transaction_filter', 'matches_fee_status', 'matches_transaction', 'filtered_finances_amounts'
          ])
    ) or exists (
        select 1 from pg_proc p
        where p.pronamespace in ('private'::regnamespace, 'public'::regnamespace)
          and (has_function_privilege('anon', p.oid, 'EXECUTE')
              or has_function_privilege('service_role', p.oid, 'EXECUTE'))
    ) then
        raise exception 'Private functions are reachable only behind an entry point of their name';
    end if;
    if to_regprocedure('public.financial_source_transaction_lookup(text,integer,bigint)') is not null
        or (select count(*) from pg_attribute
            where attrelid = 'private.transaction_filter'::regclass
                and ((attname in ('fee_statuses', 'amazon_ids') and atttypid = 'text[]'::regtype)
                    or (attname = 'selbox' and atttypid = 'boolean'::regtype))) <> 3 then
        raise exception 'Unexpected transaction filter contract';
    end if;
    if to_regclass('public.live_company_components') is not null
        or to_regclass('public.finances_amount_records') is not null
        or has_table_privilege('authenticated', 'private.reference_records', 'SELECT')
        or has_table_privilege('authenticated', 'private.inventory_acquisitions', 'SELECT')
        or has_table_privilege('authenticated', 'private.inventory_daily_captures', 'SELECT')
        or has_table_privilege('authenticated', 'private.reference_money', 'SELECT') then
        raise exception 'Views and tables that no caller reads must not be part of the API';
    end if;
    -- The scheduler's procedure commits after each company month. PostgreSQL allows that only
    -- without a SET clause and with invoker rights, so it is the one routine without
    -- search_path = ''; it must stay out of reach of the API roles.
    if not exists (
        select 1 from pg_proc p
        where p.oid = to_regprocedure('private.run_company_payout_refresh(integer)')
          and p.prokind = 'p' and p.proconfig is null and not p.prosecdef
    ) or exists (
        select 1 from unnest(array['public','anon','authenticated','service_role']) as api(role)
        where has_function_privilege(
            api.role, 'private.run_company_payout_refresh(integer)', 'EXECUTE')
    ) then
        raise exception 'The payout scheduler must be a private procedure that can commit';
    end if;
end;
$$;

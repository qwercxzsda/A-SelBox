-- The Transactions tab: the filter, the page, the count and the totals.

-- A filter of transactions. The API passes it as one JSON object with these keys, all
-- optional. The dates select whole UTC days. A list selects by exact value, and an empty
-- or missing list selects everything (the parsed filter has no list then). The search
-- lists are the client's text search resolved to exact values: a row matches when any of
-- them names it, and empty search lists match nothing.
create type private.transaction_filter as (
    date_from date, date_to date, company_ids uuid [], selbox boolean, skus text [],
    marketplaces text [],
    sources text [], amount_types text [], fee_statuses text [], search_skus text [],
    search_amount_types text [], search_marketplaces text [], search_sources text [],
    currency text, reference_ids text [], amazon_ids text []
);

-- Resolve the session's permitted companies once, before opening a read plan.
-- NULL means all companies (and SelBox); an empty array means no visible rows.
create function private.transaction_company_scope(p_companies uuid[])
returns uuid[] language sql stable security invoker set search_path = '' as $$
    select case
        when private.is_administrator() then nullif(p_companies, '{}'::uuid[])
        when coalesce(cardinality(p_companies), 0) = 0
            or private.caller_company_id() = any(p_companies)
            then array_remove(array[private.caller_company_id()], null)
        else '{}'::uuid[]
    end;
$$;

-- Parse a filter once, before the query. An unknown key or an invalid value fails, and
-- the companies become those the caller may read: null for all, an empty list for none.
-- It runs as its owner so that an invoker function can call it; the caller is still the
-- session's account.
create function private.transaction_filter(p_filter jsonb, p_raw boolean default false)
returns private.transaction_filter
language plpgsql stable security definer set search_path = '' as $$
declare
    filter private.transaction_filter;
    unknown jsonb;
    statuses constant text[] := array['APPLIED', 'MISSING_FEE', 'NOT_APPLICABLE'];
begin
    if p_filter is null or jsonb_typeof(p_filter) <> 'object' then
        raise exception 'The filter must be a JSON object' using errcode = '22023';
    end if;
    if (p_raw and p_filter ?| array['fee_statuses', 'selbox'])
        or (not p_raw and p_filter ? 'amazon_ids')
        or (p_filter ? 'selbox' and (not private.is_administrator()
            or jsonb_typeof(p_filter->'selbox') <> 'boolean')) then
        raise exception 'Invalid filter for this view' using errcode = '22023';
    end if;
    filter := jsonb_populate_record(filter, p_filter);
    unknown := p_filter - array(select jsonb_object_keys(to_jsonb(filter)));
    if unknown <> '{}' then
        raise exception 'Unknown filter keys: %',
            (select string_agg(key, ', ' order by key) from jsonb_object_keys(unknown) as key)
            using errcode = '22023';
    end if;
    if not coalesce(isfinite(filter.date_from), true)
        or not coalesce(isfinite(filter.date_to), true) then
        raise exception 'Date bounds must be finite calendar dates' using errcode = '22023';
    end if;
    if filter.date_from > filter.date_to then
        raise exception 'The start date must be on or before the end date' using errcode = '22023';
    end if;
    perform private.validate_selection(filter.company_ids);
    perform private.validate_selection(filter.fee_statuses);
    perform private.validate_selection(filter.amazon_ids);
    if not filter.fee_statuses <@ statuses then
        raise exception 'Invalid fee status' using errcode = '22023';
    end if;
    filter.fee_statuses := case when not filter.fee_statuses @> statuses
        then nullif(filter.fee_statuses, '{}') end;
    filter.amazon_ids := nullif(filter.amazon_ids, '{}');
    filter.selbox := nullif(filter.selbox, false);
    perform private.validate_selection(filter.skus);
    perform private.validate_selection(filter.reference_ids);
    perform private.validate_selection(filter.marketplaces);
    perform private.validate_selection(filter.sources);
    perform private.validate_selection(filter.amount_types);
    perform private.validate_selection(filter.search_skus);
    perform private.validate_selection(filter.search_amount_types);
    perform private.validate_selection(filter.search_marketplaces);
    perform private.validate_selection(filter.search_sources);
    if filter.currency is not null then
        perform private.require_value(filter.currency, 'private.currency_code',
            'Currency must be one of the marketplace currencies');
    end if;
    -- Filters compare stored facts. Source vocabularies belong to preprocessing and table
    -- constraints; an unmatched value simply selects no rows.
    filter.skus := nullif(filter.skus, '{}');
    filter.reference_ids := nullif(filter.reference_ids, '{}');
    filter.marketplaces := nullif(filter.marketplaces, '{}');
    filter.sources := nullif(filter.sources, '{}');
    filter.amount_types := nullif(filter.amount_types, '{}');
    filter.company_ids := private.transaction_company_scope(filter.company_ids);
    return filter;
end;
$$;

-- The fee status of an amount, from its fee base and the fee period that covers it. Both
-- period tests are written for the planner. The plain `is null` lets it read a missing
-- rate as an anti-join. `is true` around the applied test keeps it from turning the left
-- join to the fee periods into an inner join, so a page in date order still walks the
-- posting-time index and stops at its last row.
create function private.matches_fee_status(
    p_statuses text[], p_has_fee_base boolean, p_fee_period_id uuid
) returns boolean language sql immutable parallel safe
return p_statuses is null
or (not p_has_fee_base and 'NOT_APPLICABLE' = any(p_statuses))
or (p_has_fee_base and (p_fee_period_id is not null) is true and 'APPLIED' = any(p_statuses))
or (p_has_fee_base and p_fee_period_id is null and 'MISSING_FEE' = any(p_statuses));

-- The one predicate of the Transactions and Raw data reads. A raw Finances row has no
-- company and the source FINANCES. Direct measures check scope on the amount route and
-- permitted SKUs. Every other caller checks the company of the resolved row here.
-- Each indexed column is compared under its own collation, in the selections and in the
-- search. Otherwise every text parameter takes one collation from the arguments ("C" as
-- soon as one is a vocabulary domain), and the SKU and type indexes, which use the
-- database's collation, cannot serve the filter.
create function private.matches_transaction(
    p_filter private.transaction_filter, p_posted_at timestamptz, p_company_id uuid, p_sku text,
    p_marketplace_name text, p_source text, p_amount_type text, p_currency text,
    p_has_fee_base boolean, p_fee_period_id uuid, p_reference_id text,
    p_direct_scope boolean default false
) returns boolean language sql immutable parallel safe as $$
    select (p_direct_scope or (p_filter.company_ids is null and p_filter.selbox is null)
        or p_company_id = any(p_filter.company_ids)
        or (p_filter.selbox is true and p_company_id is null))
        and private.within_utc_days(p_posted_at, p_filter.date_from, p_filter.date_to)
        and (p_filter.currency is null or p_currency = p_filter.currency)
        and (p_filter.marketplaces is null
            or p_marketplace_name collate "C" = any(p_filter.marketplaces))
        and (p_filter.skus is null or p_sku collate "default" = any(p_filter.skus))
        and (p_filter.reference_ids is null
            or p_reference_id collate "default" = any(p_filter.reference_ids))
        and (p_filter.sources is null or p_source = any(p_filter.sources))
        and (p_filter.amount_types is null
            or p_amount_type collate "default" = any(p_filter.amount_types))
        and private.matches_fee_status(p_filter.fee_statuses, p_has_fee_base, p_fee_period_id)
        -- Each search list is tested for values first. The planner then sees only the
        -- lists that have some, and can answer a search from the indexes of their columns.
        and case
            when p_filter.search_skus is null and p_filter.search_amount_types is null
                and p_filter.search_marketplaces is null and p_filter.search_sources is null
                then true
            else (coalesce(cardinality(p_filter.search_skus), 0) > 0
                    and p_sku collate "default" = any(p_filter.search_skus))
                or (coalesce(cardinality(p_filter.search_amount_types), 0) > 0
                    and p_amount_type collate "default" = any(p_filter.search_amount_types))
                or (coalesce(cardinality(p_filter.search_marketplaces), 0) > 0
                    and p_marketplace_name collate "C" = any(p_filter.search_marketplaces))
                or (coalesce(cardinality(p_filter.search_sources), 0) > 0
                    and p_source = any(p_filter.search_sources))
        end;
$$;

-- Every output row takes its posting day and instant from an activity header, including
-- the earliest charge that dates invoice and warehouse rows. The local posting days of
-- the headers inside the UTC filter therefore bound every row that can match it, even
-- around midnight; callers still compare each row's exact instant. Without dates the
-- envelope is one unbounded row; dates that select no header give no row.
create function private.posting_day_envelope(p_filter private.transaction_filter)
returns table (first_day date, until_day date, marketplace text)
language sql stable as $$
    select min(h.posted_date), max(h.posted_date) + 1,
        case when cardinality(p_filter.marketplaces) = 1 then p_filter.marketplaces[1] end
    from private.finances_transactions h
    where (p_filter.date_from is not null or p_filter.date_to is not null) and h.is_activity
        and private.within_utc_days(h.posted_at, p_filter.date_from, p_filter.date_to)
        and (p_filter.marketplaces is null or h.marketplace_name = any(p_filter.marketplaces))
        and (p_filter.currency is null or h.currency = p_filter.currency)
    having (p_filter.date_from is null and p_filter.date_to is null) or count(*) > 0;
$$;

-- Translate the permitted companies to SKU values once. With the list in the custom
-- plan PostgreSQL can estimate how many amounts those companies own from SKU frequencies.
-- Fee-only reads already have a selective SKU index. Null keeps the ownership join.
create function private.transaction_owned_skus(p_filter private.transaction_filter)
returns text[] language sql stable as $$
    select case when (p_filter.company_ids is not null or p_filter.selbox is true)
        and (p_filter.fee_statuses is null or 'NOT_APPLICABLE' = any(p_filter.fee_statuses))
        then array(
            select sku from private.current_sku_assignments
            where company_id = any(p_filter.company_ids)
        ) end;
$$;

-- Pages seek their edge among direct amounts. Counts and totals use the same measures
-- without fetching display fields or batch provenance.
create function private.direct_transaction_measures(
    p_filter private.transaction_filter, p_owned_skus text[]
)
returns table (
    marketplace_name text, currency text, amount_type text, posted_at timestamptz,
    posted_date date, assignment_version_id uuid, source_amount numeric,
    fee_base numeric
) language sql stable as $$
    select t.marketplace_name::text, t.currency::text, a.amount_type::text, t.posted_at,
        t.posted_date, owner.assignment_version_id::uuid,
        a.amount::numeric, a.fee_base::numeric
    from private.finances_transactions t
    -- A finance header and its unit share a source through the version foreign keys.
    join private.source_units u on u.current_version_id = t.version_id
    join private.finances_amounts a on a.version_id = t.version_id
    -- A filter without NOT_APPLICABLE selects only amounts that have a fee base, and the
    -- table allows a fee base on SKU amounts alone. The route then needs no test, and the
    -- partial index on (sku, version_id) gives both join keys without a visit to the
    -- amount row.
    cross join lateral (select p_filter.fee_statuses is not null
        and not ('NOT_APPLICABLE' = any(p_filter.fee_statuses)) as fees_only) selection
    left join private.current_sku_assignments owner
        on (selection.fees_only or a.route = 'SKU') and a.sku = owner.sku
    -- Fee periods are read only when the filter must tell an applied fee from a missing
    -- rate, that is, when it selects exactly one of the two. Otherwise the condition is a
    -- constant false in the custom plan. No period is scanned because its presence
    -- cannot change the selection. With mixed statuses, a null join key skips all
    -- candidate periods for amounts without a fee base.
    left join public.sku_fee_periods p
        on p_filter.fee_statuses is not null
        and ('APPLIED' = any(p_filter.fee_statuses)) <> ('MISSING_FEE' = any(p_filter.fee_statuses))
        and p.assignment_version_id = case when selection.fees_only or a.fee_base is not null
            then owner.assignment_version_id end
        and p.marketplace_name = t.marketplace_name and t.posted_date >= lower(p.valid_period)
        and (upper(p.valid_period) is null or t.posted_date < upper(p.valid_period))
    where t.is_activity and (
            (not selection.fees_only and a.route = 'SELBOX'
                and (p_filter.company_ids is null or p_filter.selbox is true))
            or ((selection.fees_only or a.route = 'SKU') and case
                when p_owned_skus is null then owner.company_id is not null
                when cardinality(p_owned_skus) = 0 then false
                else a.sku = any(p_owned_skus) end)
        )
        and private.matches_transaction(p_filter, t.posted_at, owner.company_id, a.sku,
            t.marketplace_name, 'FINANCES', a.amount_type, t.currency, a.fee_base is not null,
            p.assignment_version_id, null, p_direct_scope => p_owned_skus is not null);
$$;

create function private.indirect_transaction_measures(p_filter private.transaction_filter)
returns table (
    marketplace_name text, currency text, amount_type text, posted_at timestamptz,
    posted_date date, assignment_version_id uuid, source_amount numeric,
    fee_base numeric
) language sql stable as $$
    select r.marketplace_name, r.currency, r.amount_type, r.posted_at, r.posted_date,
        null::uuid, r.source_amount, null::numeric
    from private.posting_day_envelope(p_filter) d
    cross join lateral private.indirect_financial_amounts(null, null, d.first_day, d.until_day,
        d.marketplace, p_filter.amount_types, p_filter.reference_ids, p_filter.sources,
        p_selbox_only => p_filter.selbox is true and p_filter.company_ids is null,
        p_include_dependencies => false) r
    where r.outcome in ('COMPANY', 'SELBOX') and private.matches_transaction(
        p_filter, r.posted_at, r.company_id, r.sku, r.marketplace_name, r.source, r.amount_type,
        r.currency, false, null, r.reference_id);
$$;

create function private.transaction_count(p_filter jsonb) returns text
language plpgsql stable security definer
set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
declare
    filter private.transaction_filter := private.transaction_filter(p_filter);
    owned_skus text[];
    direct_rows bigint;
begin
    if cardinality(filter.company_ids) = 0 then return '0'; end if;
    -- A dated count probes the covering amount index by header. A large SKU list
    -- in that index condition can make a heap probe look cheaper.
    if filter.date_from is null and filter.date_to is null then
        owned_skus := private.transaction_owned_skus(filter);
    end if;
    -- Give the direct scan its own aggregate plan, without the reference CTEs.
    select count(*) into direct_rows
    from private.direct_transaction_measures(filter, owned_skus);
    return (direct_rows + (
        select count(*) from private.indirect_transaction_measures(filter)
    ))::text;
end;
$$;

create function public.transaction_count(p_filter jsonb default '{}') returns text
language sql stable security invoker set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
    select private.transaction_count(p_filter);
$$;

-- A transaction row of the API: the fields of an outcome that the Transactions tab shows,
-- including its scoped Amazon reference, with every number and the instant as exact text.
-- The function inlines, so a page computes only these fields and pays no call per row.
create function private.transaction_row(p_outcome private.outcome) returns jsonb
language sql stable parallel safe
return jsonb_build_object(
    'source', p_outcome.source,
    'source_row_id', p_outcome.source_row_id,
    'source_version_id', p_outcome.source_version_id,
    'unit_id', p_outcome.unit_id,
    'preprocess_version', p_outcome.preprocess_version,
    'seller_namespace', p_outcome.seller_namespace,
    'amazon_scope', p_outcome.amazon_scope,
    'route', p_outcome.route,
    'reference_id', p_outcome.reference_id,
    'marketplace_name', p_outcome.marketplace_name,
    'posted_date', p_outcome.posted_date,
    'posted_at', private.utc_text(p_outcome.posted_at),
    'sku', p_outcome.sku,
    'amount_type', p_outcome.amount_type,
    'currency', p_outcome.currency,
    'base_amount', p_outcome.base_amount::text,
    'tax_amount', p_outcome.tax_amount::text,
    'source_amount', p_outcome.source_amount::text,
    'quantity', p_outcome.quantity::text,
    'fee_base', p_outcome.fee_base::text,
    'outcome', p_outcome.outcome,
    'selbox_group', p_outcome.selbox_group,
    'company_id', p_outcome.company_id,
    'key_id', p_outcome.key_id,
    'assignment_version_id', p_outcome.assignment_version_id,
    'fee_period_id', p_outcome.fee_period_id,
    'fee_rate_percent', p_outcome.fee_rate_percent::text,
    'fee_status', p_outcome.fee_status,
    'fee_amount', p_outcome.fee_amount::text,
    'company_amount', p_outcome.company_amount::text
);

create function private.transaction_page(
    p_filter jsonb, p_limit integer, p_offset bigint, p_order_by text, p_direction text
) returns jsonb
language plpgsql stable security definer
set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
declare
    filter private.transaction_filter;
    result jsonb;
    edge date;
    fees_only boolean;
    sort_field text;
    tie_direction text;
begin
    perform private.validate_page_bounds(p_limit, p_offset);
    if p_direction is null or p_direction not in ('asc', 'desc')
        or p_order_by is null or p_order_by not in ('date', 'amount') then
        raise exception 'Invalid page options' using errcode = '22023';
    end if;
    filter := private.transaction_filter(p_filter);
    if cardinality(filter.company_ids) = 0 then
        return jsonb_build_object('rows', '[]'::jsonb);
    end if;
    -- Amount ordering sorts at most 10,001 candidates and fails beyond 10,000.
    sort_field := case p_order_by when 'date' then 'posted_at' else 'source_amount' end;
    tie_direction := case when p_order_by = 'date' then p_direction else 'asc' end;
    -- Reference rows only add rows, so a page in date order ends at or before the
    -- (limit + offset)-th direct amount the caller can see. The whole UTC days up to that
    -- amount hold every row of the page; with fewer direct amounts the requested range does.
    if p_order_by = 'date' then
        -- Without NOT_APPLICABLE every matching row has a fee base and is a direct amount.
        -- A short page then has an exact edge too, and an empty one is the whole answer.
        fees_only := filter.fee_statuses is not null
            and not ('NOT_APPLICABLE' = any(filter.fee_statuses));
        execute format($edge$
            select (%s(page.posted_at) at time zone 'UTC')::date
            from (select m.posted_at from private.direct_transaction_measures($1, $5) m
                order by m.posted_at %s limit $2 offset $3) page
            having count(*) = $2 or $4
        $edge$, case p_direction when 'desc' then 'min' else 'max' end, p_direction)
        into edge using filter, p_limit, p_offset, fees_only,
            private.transaction_owned_skus(filter);
        if fees_only and edge is null then return jsonb_build_object('rows', '[]'::jsonb); end if;
        if p_direction = 'desc' then
            filter.date_from := greatest(filter.date_from, edge);
        else
            filter.date_to := least(filter.date_to, edge);
        end if;
    end if;
    execute format($query$
        with facts as %4$s (
            select c.* from private.posting_day_envelope($1) d
            cross join lateral private.company_outcomes(
                d.first_day, d.until_day, d.marketplace, ($1).amount_types,
                ($1).reference_ids, ($1).sources,
                p_selbox_only => ($1).selbox is true and ($1).company_ids is null,
                p_include_dependencies => false
            ) c
            where private.matches_transaction($1, c.posted_at, c.company_id, c.sku,
                c.marketplace_name, c.source, c.amount_type, c.currency, c.fee_base is not null,
                c.fee_period_id, c.reference_id)
            %5$s
        ),
        page as (select * from facts order by %1$I %2$s, source %3$s,
            source_row_id %3$s limit $2 offset $3)
        select case when $4 and (select count(*) from facts) > 10000 then null
            else jsonb_build_object(
            'rows', coalesce((select jsonb_agg(private.transaction_row(p)
                order by %1$I %2$s, source %3$s, source_row_id %3$s) from page p), '[]')) end
    $query$, sort_field, p_direction, tie_direction,
        case p_order_by when 'amount' then 'materialized' else 'not materialized' end,
        case p_order_by when 'amount' then 'limit 10001' else '' end)
    into result using filter, p_limit, p_offset, p_order_by = 'amount';
    if result is null then raise exception 'Amount ordering exceeds the row limit'
        using errcode = '22023',
        detail = '{"code":"AMOUNT_ORDER_LIMIT","limit":10000}'; end if;
    return result;
end;
$$;

create function public.transaction_page(
    p_filter jsonb default '{}', p_limit integer default 25, p_offset bigint default 0,
    p_order_by text default 'date', p_direction text default 'desc'
) returns jsonb
language sql stable security invoker set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
    select private.transaction_page(p_filter, p_limit, p_offset, p_order_by, p_direction);
$$;

-- Aggregate the caller's permitted company rows within the requested UTC dates.
-- Exact numeric sums retain the distinction between missing fees and zero.
create function private.transaction_totals(
    p_filter jsonb, p_group_by_type boolean, p_granularity text
) returns jsonb
language plpgsql stable security definer
set search_path = ''
set plan_cache_mode = 'force_custom_plan'
as $$
declare
    filter private.transaction_filter := private.transaction_filter(p_filter);
    owned_skus text[];
    result jsonb;
begin
    if filter.date_from is null and filter.date_to is null then
        raise exception 'At least one date bound is required' using errcode = '22023';
    end if;
    if p_group_by_type is null then
        raise exception 'Grouping preference is required' using errcode = '22023';
    end if;
    if p_granularity is not null and p_granularity not in ('day', 'week') then
        raise exception 'Trend granularity must be day or week' using errcode = '22023';
    end if;
    if cardinality(filter.company_ids) = 0 then
        return jsonb_build_object('rows', '[]'::jsonb);
    end if;
    owned_skus := private.transaction_owned_skus(filter);
    result := (
        -- Within a rate version, marketplace and local day, the exact percentage is
        -- linear. Groups with a fee base retain their pricing day and assignment.
        with measures as (
            select * from private.direct_transaction_measures(filter, owned_skus)
            union all
            select * from private.indirect_transaction_measures(filter)
        ), basis as (
            select c.marketplace_name, c.currency,
                case when p_group_by_type or p_granularity is not null then c.amount_type end
                    as amount_type,
                date_trunc(p_granularity, c.posted_at at time zone 'UTC')::date as period_start,
                case when c.fee_base is not null then c.assignment_version_id end as rate_version,
                case when c.fee_base is not null then c.posted_date end as rate_day,
                sum(c.source_amount) as source_amount, sum(c.fee_base) as fee_base, count(*)
                    as row_count
            from measures c group by 1, 2, 3, 4, 5, 6
        ), totals as (
            select case when not p_group_by_type or p_granularity is not null
                then c.marketplace_name end as marketplace_name,
                c.currency, c.amount_type, c.period_start, sum(c.source_amount)
                    as source_amount,
                sum(fee.amount) as fee_amount,
                sum(private.company_amount(c.source_amount, fee.amount, false)) as company_amount,
                sum(c.row_count) as row_count,
                coalesce(sum(c.row_count) filter (where fee.amount is not null), 0)
                    as known_company_count
            from basis c left join public.sku_fee_periods p
                on p.assignment_version_id = c.rate_version
                and p.marketplace_name = c.marketplace_name and p.valid_period @> c.rate_day
            cross join lateral(select case when c.fee_base is null then 0::numeric
                else private.calculate_fee_amount(c.fee_base, p.fee_rate_percent) end amount) fee
            group by 1, 2, 3, 4
        ),
        -- One group beyond the limit shows that the limit is exceeded.
        bounded_groups as materialized (
            select t.* from totals as t
            limit 100001
        )
        select case when (select count(*) from bounded_groups) <= 100000 then jsonb_build_object(
            'rows', coalesce((select jsonb_agg(jsonb_build_object(
                'marketplace_name', p.marketplace_name,
                'currency', p.currency, 'amount_type', p.amount_type,
                'period_start', p.period_start,
                'source_amount', p.source_amount::text, 'fee_amount', p.fee_amount::text,
                'company_amount', p.company_amount::text, 'row_count', p.row_count::text,
                'known_company_count', p.known_company_count::text
            ) order by p.marketplace_name collate "C" nulls first,
                p.currency collate "C", p.period_start nulls first,
                p.amount_type collate "C" nulls first)
                from bounded_groups as p), '[]'::jsonb)
        ) end
    );
    if result is null then
        raise exception 'Transaction totals exceed 100000 groups; select a shorter date range or narrower filters'
            using errcode = '22023',
                detail = '{"code":"TRANSACTION_TOTAL_GROUP_LIMIT","limit":100000}';
    end if;
    return result;
end;
$$;

create function public.transaction_totals(
    p_filter jsonb, p_group_by_type boolean default false, p_granularity text default null
) returns jsonb
language sql stable security invoker set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
    select private.transaction_totals(p_filter, p_group_by_type, p_granularity);
$$;

-- The outcome of every amount, for live reads and payout replay: version selection, direct
-- and indirect amounts, and calculate_amounts.
-- Keep the column order of the outcome type in the positional UNION branches.
-- noqa: disable=ST06

-- Version selections are shared by live screens and immutable payout replay.
-- Null selects current pointers. An empty array deliberately selects no versions.
-- Each selection has one join form: the CASE folds as soon as the planner sees the
-- argument, so a live read is a plain join that can start from either side, and replay
-- reads only its pinned versions. preprocess_version names the preprocessing of the batch
-- that made the version current, so only a live row has one. It is a selected column: a
-- read that does not show it never looks it up.
-- Source, marketplace, currency and kind keep their domain types in these selections: a
-- comparison with a literal or a parameter then uses the column's "C" collation, as the
-- tables' indexes do. Callers cast them to text where they enter a result or a UNION ALL.

-- Units of every source but Finances: the documents and ledger months that references
-- and products resolve against.
create function private.selected_report_units(p_versions uuid[])
returns table (
    unit_id uuid, version_id uuid, source private.amazon_source, seller_namespace text,
    amazon_scope text, unit_key text, preprocess_version text
)
language sql stable as $$
    select u.id, v.id, u.source, u.seller_namespace, u.amazon_scope, u.unit_key,
        b.preprocess_version
    from private.source_units u
    join private.source_unit_versions v on v.unit_id = u.id and case when p_versions is null
        then v.id = u.current_version_id else v.id = any(p_versions) end
    left join private.source_preprocess_batches b
        on p_versions is null and b.id = u.current_batch_id
    where u.source <> 'FINANCES';
$$;

-- Reference costs use the Finances sign. Marketplace is part of the storage key only. The
-- route of an invoice line with a campaign is CAMPAIGN, the assignment kind that owns it.
create view private.reference_money with (security_invoker = true) as
select
    i.version_id,
    l.id,
    'AD_INVOICE' as source, -- noqa: RF04
    i.currency,
    null::text as marketplace_key,
    l.campaign_id as reference_id,
    case when l.campaign_id is null then 'SELBOX' else 'CAMPAIGN' end as route,
    null::text as fnsku,
    null::text as asin,
    null::date as ledger_first_month,
    null::date as ledger_last_month,
    -l.base_amount as base_amount,
    -l.tax_amount as tax_amount,
    l.adjustment_kind
from private.ad_invoices as i
inner join private.ad_invoice_lines as l on i.version_id = l.version_id
union all
select
    version_id,
    id,
    'STORAGE' as source, -- noqa: RF04
    currency,
    marketplace_name as marketplace_key,
    null as reference_id,
    'FNSKU' as route,
    fnsku,
    asin,
    ledger_first_month,
    ledger_last_month,
    -base_amount as base_amount,
    -tax_amount as tax_amount,
    null as adjustment_kind
from private.storage_rows
union all
select
    version_id,
    id,
    'AGED_STORAGE' as source, -- noqa: RF04
    currency,
    marketplace_name as marketplace_key,
    null as reference_id,
    'FNSKU' as route,
    fnsku,
    asin,
    ledger_first_month,
    ledger_last_month,
    -base_amount as base_amount,
    -tax_amount as tax_amount,
    null as adjustment_kind
from private.aged_storage_rows
union all
select
    version_id,
    id,
    'REMOVAL_ORDER' as source, -- noqa: RF04
    currency,
    null as marketplace_key,
    removal_order_id as reference_id,
    'FNSKU' as route,
    fnsku,
    null as asin,
    ledger_first_month,
    ledger_last_month,
    -base_amount as base_amount,
    -tax_amount as tax_amount,
    null as adjustment_kind
from private.removal_order_rows
where base_amount is not null;

-- The one row of the calculation: an amount, the source row and unit it came from, its
-- outcome (COMPANY, SELBOX or DIFFERENCE), the SKU assignment and fee period that priced
-- it, and every version it depends on. The functions of the calculation return this type;
-- a reader names the fields it shows.
create type private.outcome as (
    source text,
    source_row_id uuid,
    source_version_id uuid,
    unit_id uuid,
    preprocess_version text,
    seller_namespace text,
    amazon_scope text,
    marketplace_name text,
    posted_date date,
    posted_at timestamptz,
    currency text,
    amount_type text,
    route text,
    reference_id text,
    sku text,
    skus text [],
    fnsku text,
    asin text,
    base_amount numeric, tax_amount numeric,
    -- base_amount + tax_amount
    source_amount numeric,
    quantity numeric, fee_base numeric,
    outcome text,
    selbox_group text,
    reason text,
    company_id uuid,
    key_id uuid,
    assignment_version_id uuid,
    fee_period_id uuid,
    fee_rate_percent numeric,
    fee_status text,
    fee_amount numeric,
    company_amount numeric,
    source_versions uuid [], assignment_versions uuid []
);

-- Select the same immutable headers for live and saved reads. A date bound, a page limit
-- or a set of amounts can drive the header scan and look up each header's unit by index.
create function private.selected_finance_headers(p_versions uuid[])
returns table (
    version_id uuid, unit_id uuid, seller_namespace text, amazon_scope text,
    transaction_id text, preprocess_version text,
    marketplace_name public.marketplace_name, posted_date date, posted_at timestamptz,
    currency private.currency_code, is_activity boolean
) language sql stable as $$
    select t.version_id, u.id, u.seller_namespace, u.amazon_scope, u.unit_key,
        b.preprocess_version, t.marketplace_name, t.posted_date, t.posted_at, t.currency,
        t.is_activity
    from private.finances_transactions t
    join private.source_units u on case when p_versions is null
        then u.current_version_id = t.version_id
        else u.id = (select v.unit_id from private.source_unit_versions v where v.id = t.version_id)
    end
    left join private.source_preprocess_batches b
        on p_versions is null and b.id = u.current_batch_id
    where p_versions is null or t.version_id = any(p_versions);
$$;

create function private.selected_assignments(p_versions uuid[])
returns table (
    key_id uuid, kind public.assignment_kind, native_id text, seller_namespace text,
    amazon_scope text, id uuid, company_id uuid
) language sql stable as $$
    select k.id, k.kind, k.native_id, k.seller_namespace, k.amazon_scope, v.id, v.company_id
    from public.assignment_keys k
    join public.assignment_versions v on v.id = k.current_version_id
    where p_versions is null
    union all
    select k.id, k.kind, k.native_id, k.seller_namespace, k.amazon_scope, v.id, v.company_id
    from public.assignment_versions v
    join public.assignment_keys k on k.id = v.key_id
    where p_versions is not null and v.id = any(p_versions);
$$;

-- SelBox's fee on a fee base. It stays inlinable: no SET clause and no data access.
create function private.calculate_fee_amount(p_fee_base numeric, p_fee_rate_percent numeric)
returns numeric
language sql immutable parallel safe
return -(p_fee_base * p_fee_rate_percent * 0.01);

-- A difference contributes zero. For both company and SelBox outcomes a missing fee
-- propagates through addition, so sums retain only priced amounts.
create function private.company_amount(p_source numeric, p_fee numeric, p_difference boolean)
returns numeric language sql immutable parallel safe
return case when p_difference then 0 else p_source + p_fee end;

-- Only direct SKU and account amounts have an outcome without a reference lookup.
create function private.direct_outcome(p_route text, p_has_owner boolean)
returns text language sql immutable parallel safe
return case
    when p_route = 'SELBOX' then 'SELBOX'
    when p_route = 'SKU' then case when p_has_owner then 'COMPANY' else 'DIFFERENCE' end
end;

-- A seller SKU or account charge has no invoice, order or ledger dependency, and names no
-- reference (the check on finances_amounts.reference_id), so the reference ID is a constant
-- null and a filter on reference IDs removes this path when the query is planned.
-- Keep this path inlinable so the caller can filter the header, amount and owner
-- before joining fees or constructing provenance arrays.
create function private.direct_financial_amounts(
    p_source_versions uuid[], p_assignment_versions uuid[]
)
returns setof private.outcome language sql stable as $$
    select 'FINANCES'::text, a.id::uuid, h.version_id, h.unit_id,
        h.preprocess_version, h.seller_namespace, h.amazon_scope, h.marketplace_name::text,
        h.posted_date, h.posted_at, h.currency::text, a.amount_type::text, a.route::text,
        null::text, a.sku, case when a.route = 'SKU' then array[a.sku] end, a.fnsku, a.asin,
        case when a.amount_part = 'TAX' then 0 else a.amount end,
        case when a.amount_part = 'TAX' then a.amount else 0 end,
        a.amount::numeric, a.quantity::numeric, a.fee_base::numeric,
        private.direct_outcome(a.route, owner.company_id is not null),
        a.selbox_group::text, case when a.route = 'SKU' and owner.company_id is null
            then 'NO_ASSIGNMENT' end,
        owner.company_id, owner.key_id, owner.id, p.id::uuid, p.fee_rate_percent,
        case when a.fee_base is null then 'NOT_APPLICABLE' when p.id is null then 'MISSING_FEE'
            else 'APPLIED' end,
        fee.amount, private.company_amount(a.amount, fee.amount,
            a.route = 'SKU' and owner.company_id is null),
        array[h.version_id], case when owner.id is null then '{}'::uuid[] else array[owner.id] end
    from private.selected_finance_headers(p_source_versions) h
    join private.finances_amounts a on a.version_id = h.version_id
    left join private.selected_assignments(p_assignment_versions) owner
        on a.route = 'SKU' and owner.kind = 'SKU' and owner.native_id = a.sku
    -- The date is tested against the period's bounds, not with @>: the planner cannot
    -- estimate range containment and would probe every period of the marketplace that
    -- holds the date. A period starts on a finite day and ends on an open or exclusive one.
    left join public.sku_fee_periods p on a.fee_base is not null
        and p.assignment_version_id = owner.id
        and p.marketplace_name = h.marketplace_name
        and h.posted_date >= lower(p.valid_period)
        and (upper(p.valid_period) is null or h.posted_date < upper(p.valid_period))
    cross join lateral (select case when a.fee_base is null then 0::numeric
        else private.calculate_fee_amount(a.fee_base, p.fee_rate_percent) end as amount) fee
    where h.is_activity and a.route in ('SKU', 'SELBOX');
$$;

-- The rows of the reference calculation before ownership: routed Finances charges, the rows
-- of the invoices and reports they name, and the differences between the two. They depend
-- on sources only. This is PL/pgSQL so that the joins that resolve owners are planned for
-- its declared row count; a chain of CTEs is estimated at one row, whatever it holds.
-- A reference row has the amount type of a routed Finances charge or the adjustment kind
-- of an invoice line. When no source row has one of the requested types, nothing is
-- calculated.
create function private.reference_rows(
    p_source_versions uuid[], p_from date, p_until date, p_marketplace text,
    p_amount_types text[], p_reference_ids text[], p_sources text[],
    p_include_dependencies boolean default true
) returns table (
    source text, source_row_id uuid, source_version_id uuid, unit_id uuid,
    preprocess_version text, seller_namespace text, amazon_scope text, marketplace_name text,
    posted_date date, posted_at timestamptz, currency text, amount_type text, route text,
    reference_id text, sku text, fnsku text, asin text, ledger_first_month date,
    ledger_last_month date, base_amount numeric, tax_amount numeric, quantity numeric,
    selbox_group text, variance text, supporting uuid[]
) language plpgsql stable rows 5000
set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
#variable_conflict use_column
begin
    if p_amount_types is not null and not exists (
        select 1 from private.finances_amounts a
        where a.route not in ('SKU', 'SELBOX') and a.amount_type = any(p_amount_types)
    ) and not exists (
        select 1 from private.ad_invoice_lines l where l.adjustment_kind = any(p_amount_types)
    ) then
        return;
    end if;
    return query
    with activity as materialized (
        select h.version_id, h.unit_id, h.seller_namespace, h.amazon_scope,
            h.transaction_id, h.preprocess_version, h.marketplace_name::text,
            h.posted_date, h.posted_at, h.currency::text, a.id,
            a.amount_number, a.route::text as route, a.amount_type::text as amount_type,
            a.reference_id, a.sku, a.fnsku, a.asin, a.quantity, a.ledger_first_month,
            a.ledger_last_month,
            private.document_unit_key(a.route, a.reference_id, a.covered_month)
                collate "default" as ref_key,
            private.document_marketplace_key(a.route, h.marketplace_name) as marketplace_key,
            case when a.amount_part = 'TAX' then 0 else a.amount end as base_amount,
            case when a.amount_part = 'TAX' then a.amount else 0 end as tax_amount
        from private.finances_amounts a
        join private.selected_finance_headers(p_source_versions) h using (version_id)
        where h.is_activity and a.route not in ('SKU', 'SELBOX')
            -- A document charge can also produce a Finances variance. Keep the entire
            -- charge group whenever its key or any line of its document could match.
            and (p_sources is null or 'FINANCES' = any(p_sources) or a.route = any(p_sources))
            and (p_reference_ids is null or a.reference_id = any(p_reference_ids)
                or private.document_unit_key(a.route, a.reference_id, a.covered_month)
                    collate "default" = any(p_reference_ids)
                or (a.route, a.reference_id) in (
                    select u.source, u.unit_key
                    from private.reference_money m
                    join private.selected_report_units(p_source_versions) u
                        on u.version_id = m.version_id
                    where m.source in ('AD_INVOICE', 'REMOVAL_ORDER')
                        and m.reference_id = any(p_reference_ids)
                        and (p_sources is null or m.source = any(p_sources))
                ))
    ), controls as materialized (
        select distinct on (seller_namespace, amazon_scope, route, ref_key, marketplace_key,
            currency) c.*,
            -- A matching charge can be in a different month or marketplace than its key's
            -- earliest charge. Scope the key only after its full control and anchor have
            -- been computed.
            bool_or((p_from is null or c.posted_date >= p_from)
                and (p_until is null or c.posted_date < p_until)
                and (p_marketplace is null or c.marketplace_name = p_marketplace)) over w
                    as in_scope,
            sum(base_amount) over w charge_base, sum(tax_amount) over w charge_tax,
                -- Payouts pin the charge versions. A list or aggregate would carry the
                -- same array through the ownership sort once for every document line.
                case when p_include_dependencies then array_agg(version_id::uuid) over w end
                as supporting
        from activity c where ref_key is not null
        window w as (partition by seller_namespace, amazon_scope, route, ref_key, marketplace_key,
            currency
            order by posted_at, transaction_id collate "C",
                amount_number rows between unbounded preceding and unbounded following)
        order by seller_namespace, amazon_scope, route, ref_key, marketplace_key, currency,
            posted_at, transaction_id collate "C", amount_number
    ), control_units as materialized (
        -- Resolve the account and native charge key before looking up any money rows.
        -- Joining invoice/report rows merely by currency creates a large intermediate set.
        -- The document's subtotal and row count are one index lookup per control.
        select c.*, u.unit_id as reference_unit_id, u.version_id as reference_version_id,
            u.preprocess_version as reference_preprocess_version,
            s.base_amount as reference_base, s.tax_amount as reference_tax,
            s.row_count as reference_row_count
        from controls c
        left join private.selected_report_units(p_source_versions) u
            on u.source = c.route and u.unit_key = c.ref_key
            and u.seller_namespace = c.seller_namespace and u.amazon_scope = c.amazon_scope
        cross join lateral (
            select sum(m.base_amount) as base_amount, sum(m.tax_amount) as tax_amount,
                count(*) as row_count
            from private.reference_money m
            where m.version_id = u.version_id and m.source = c.route
                and m.currency = c.currency and coalesce(m.marketplace_key, '') = c.marketplace_key
        ) s
        where c.in_scope
    ), matched as materialized (
        select c.seller_namespace, c.amazon_scope, c.marketplace_name,
            c.posted_date, c.posted_at, c.currency, c.amount_type, c.ref_key, c.supporting,
            c.route as source, c.reference_unit_id as unit_id, c.reference_version_id as version_id,
            c.reference_preprocess_version as preprocess_version, m.id as line_id, m.route,
            m.reference_id, m.fnsku, m.asin, m.ledger_first_month, m.ledger_last_month,
            m.base_amount, m.tax_amount, m.adjustment_kind
        from control_units c
        -- OFFSET 0 keeps this one index lookup per control. Joined directly, the planner
        -- hashes every invoice and report row, however few documents are in scope.
        cross join lateral (
            select * from private.reference_money m
            where m.version_id = c.reference_version_id and m.source = c.route
                and m.currency = c.currency and coalesce(m.marketplace_key, '') = c.marketplace_key
            offset 0
        ) m
    ), all_inputs as (
        -- The first branch casts its domain columns, so the result has the declared base types.
        select 'FINANCES'::text source, id::uuid source_row_id, version_id source_version_id,
            unit_id, preprocess_version, seller_namespace,
            amazon_scope, marketplace_name, posted_date, posted_at, currency, amount_type,
            route, reference_id::text, sku::text, fnsku::text, asin::text,
            ledger_first_month::date, ledger_last_month::date, base_amount, tax_amount,
            quantity::numeric, null::text as selbox_group, null::text variance,
            array[version_id] as supporting
        from activity where ref_key is null
        union all
        select m.source, m.line_id, m.version_id, m.unit_id, m.preprocess_version,
            m.seller_namespace, m.amazon_scope, m.marketplace_name,
            m.posted_date, m.posted_at, m.currency, coalesce(m.adjustment_kind, m.amount_type),
                m.route,
            coalesce(m.reference_id, m.ref_key), null, m.fnsku, m.asin, m.ledger_first_month,
                m.ledger_last_month,
            m.base_amount, m.tax_amount, null, case when m.route = 'SELBOX' then 'ACCOUNT_FEE' end,
                null, m.supporting || m.version_id
        from matched m
        union all
        select 'FINANCES', f.id, f.version_id, f.unit_id, f.preprocess_version,
            f.seller_namespace, f.amazon_scope, f.marketplace_name,
            f.posted_date, f.posted_at, f.currency, f.amount_type, f.route, f.ref_key, null,
                null, null, null, null,
            f.base_amount, f.tax_amount, null, null, 'REFERENCE_NOT_FOUND',
            c.supporting || array[c.reference_version_id]::uuid[]
        from activity f join control_units c using(seller_namespace, amazon_scope, route, ref_key,
            marketplace_key, currency)
        where c.reference_row_count = 0
        union all
        -- A balancing row is a Finances row: it carries the charge it balances.
        select 'FINANCES', c.id, c.version_id, c.unit_id, c.preprocess_version,
            c.seller_namespace, c.amazon_scope, c.marketplace_name,
            c.posted_date, c.posted_at, c.currency, c.amount_type, c.route, c.ref_key, null,
                null, null, null, null,
            x.base, x.tax, null, null, x.reason, c.supporting
        from control_units c
        cross join lateral (select private.currency_decimals(c.currency) as decimals) d
        cross join lateral (values
            ('ROUNDING', round(c.reference_base, d.decimals)-c.reference_base,
                round(c.reference_tax, d.decimals)-c.reference_tax),
            ('TOTALS_DIFFER', c.charge_base-round(c.reference_base, d.decimals),
                c.charge_tax-round(c.reference_tax, d.decimals))
        ) x(reason, base, tax) where c.reference_row_count > 0 and (x.base <> 0 or x.tax <> 0)
        union all
        select 'FINANCES', f.id, f.version_id, f.unit_id, f.preprocess_version,
            f.seller_namespace, f.amazon_scope, location.marketplace_name,
            location.posted_date, location.posted_at, f.currency, f.amount_type, f.route,
                f.ref_key, null,
                null, null, null, null,
            location.sign*f.base_amount, location.sign*f.tax_amount, null, null,
                'CHARGED_IN_ANOTHER_MONTH', c.supporting
        from activity f join control_units c using(seller_namespace, amazon_scope, route, ref_key,
            marketplace_key, currency)
        cross join lateral (values (1, f.marketplace_name, f.posted_date, f.posted_at), (-1,
            c.marketplace_name, c.posted_date, c.posted_at))
            location(sign, marketplace_name, posted_date, posted_at)
        where c.reference_row_count > 0
            and (date_trunc('month', f.posted_date), f.marketplace_name) <> (date_trunc('month',
            c.posted_date), c.marketplace_name)
            and (f.base_amount <> 0 or f.tax_amount <> 0)
    )
    select i.* from all_inputs i
    where (p_from is null or i.posted_date >= p_from)
        and (p_until is null or i.posted_date < p_until)
        and (p_marketplace is null or i.marketplace_name = p_marketplace)
        and (p_amount_types is null or i.amount_type = any(p_amount_types))
        and (p_sources is null or i.source = any(p_sources))
        and (p_reference_ids is null or i.reference_id = any(p_reference_ids));
end;
$$;

-- Who owns each reference row. Rows that share a ledger or order lookup get one lookup_id,
-- so each lookup is resolved once and joined back on that number.
create function private.indirect_financial_amounts(
    p_source_versions uuid[], p_assignment_versions uuid[],
    p_from date default null, p_until date default null, p_marketplace text default null,
    p_amount_types text[] default null, p_reference_ids text[] default null,
    p_sources text[] default null, p_selbox_only boolean default false,
    p_include_dependencies boolean default true
)
returns setof private.outcome language sql stable as $$
    with inputs as materialized (
        select r.*, key.code, case when key.needed then dense_rank() over (
            partition by key.needed order by r.seller_namespace, r.amazon_scope, r.route,
                r.ledger_first_month, r.ledger_last_month, key.code
        ) end as lookup_id
        from private.reference_rows(
            p_source_versions, p_from, p_until, p_marketplace, p_amount_types,
            p_reference_ids, case when p_selbox_only then array['AD_INVOICE'] else p_sources end,
            p_include_dependencies
        ) r
        cross join lateral (select
            r.variance is null and r.route in ('FNSKU', 'ASIN', 'CUSTOMER_ORDER') as needed,
            case r.route when 'FNSKU' then r.fnsku when 'ASIN' then r.asin
                else r.reference_id end as code
        ) key
        -- Only an invoice line without a campaign produces an indirect SelBox outcome.
        where not p_selbox_only or (r.route = 'SELBOX' and r.variance is null
            and (p_sources is null or r.source = any(p_sources)))
    ), lookup_keys as materialized (
        select distinct on (lookup_id) lookup_id, seller_namespace, amazon_scope, route,
            ledger_first_month, ledger_last_month, code
        from inputs where lookup_id is not null order by lookup_id
    ), lookup_months as materialized (
        select k.lookup_id, k.seller_namespace, k.amazon_scope, k.route, k.code, m.month,
            u.version_id
        from lookup_keys k
        cross join lateral generate_series(k.ledger_first_month::timestamp,
            k.ledger_last_month::timestamp, interval '1 month') m(month)
        left join private.selected_report_units(p_source_versions) u
            on u.source = 'INVENTORY_LEDGER'
            and u.seller_namespace = k.seller_namespace and u.amazon_scope = k.amazon_scope
            and u.unit_key = to_char(m.month, 'YYYY-MM')
    ), month_coverage as (
        select lookup_id, bool_or(version_id is null) as missing_month,
            array_agg(version_id order by month) filter (where version_id is not null)
                as version_ids
        from lookup_months group by lookup_id
    ), products as (
        select distinct m.lookup_id, l.sku, null::uuid as order_version
        from lookup_months m
        join private.inventory_ledger_rows l on l.version_id = m.version_id
            and l.month = m.month::date
            and (case m.route when 'FNSKU' then l.fnsku when 'ASIN' then l.asin end) = m.code
        union all
        select distinct k.lookup_id, a.sku, t.version_id::uuid
        from lookup_keys k join private.finances_transactions t on t.customer_order_id = k.code
        join private.source_unit_versions v on v.id = t.version_id
        join private.source_units u on u.id = v.unit_id and u.seller_namespace = k.seller_namespace
            and u.amazon_scope = k.amazon_scope
        join private.finances_amounts a on a.version_id = t.version_id and a.route = 'SKU'
        where k.route = 'CUSTOMER_ORDER' and case when p_source_versions is null
            then t.version_id = u.current_version_id else t.version_id = any(p_source_versions) end
    ), product_owners as (
        select p.lookup_id, array_agg(distinct p.sku order by p.sku) as skus,
            count(distinct a.company_id) as owner_count, count(p.sku) > count(a.company_id)
                as unassigned,
            min(a.company_id::text)::uuid as owner,
            array_agg(distinct p.order_version order by p.order_version)
                filter (where p.order_version is not null) as order_versions,
            array_agg(distinct a.id order by a.id) filter (where a.id is not null) as assignment_ids
        from products p
        left join private.selected_assignments(p_assignment_versions) a
            on a.kind = 'SKU' and a.native_id = p.sku
        group by p.lookup_id
    ), lookups as materialized (
        select k.lookup_id, o.skus, o.assignment_ids,
            case when o.owner_count = 1 and not o.unassigned then o.owner end as company_id,
            coalesce(m.version_ids, '{}'::uuid[]) || coalesce(o.order_versions, '{}'::uuid[])
                as source_ids,
            case when o.owner_count > 1 then 'SPLIT_OWNERSHIP'
                when o.unassigned then 'NO_ASSIGNMENT'
                when o.skus is not null then null
                when k.route = 'CUSTOMER_ORDER' then 'REFERENCE_NOT_FOUND'
                when m.missing_month then 'LEDGER_MONTH_NOT_LOADED'
                else 'NOT_IN_LEDGER' end as reason
        from lookup_keys k left join product_owners o using (lookup_id)
        left join month_coverage m using (lookup_id)
    ), resolved as (
        select i.*, q.skus as resolved_skus, coalesce(a.company_id, q.company_id)::uuid as owner,
            case when i.variance is not null then i.variance
                when i.route = 'SELBOX' or coalesce(a.company_id, q.company_id) is not null
                    then null
                when i.route in ('PROMOTION', 'SHIPMENT', 'CAMPAIGN') then
                    case when i.reference_id is null then 'NO_ID_ON_CHARGE' else 'NO_ASSIGNMENT' end
                when i.route in ('AD_INVOICE', 'REMOVAL_ORDER') and i.reference_id is null
                    then 'NO_ID_ON_CHARGE'
                else q.reason end reason,
            coalesce(q.source_ids, '{}') || i.supporting deps,
            case when a.id is not null then array[a.id::uuid] else coalesce(q.assignment_ids,
                '{}') end owners
        from inputs i
        left join private.selected_assignments(p_assignment_versions) a
            on i.variance is null and a.kind = i.route
            and a.native_id = i.reference_id and a.seller_namespace = i.seller_namespace
            and a.amazon_scope = i.amazon_scope
        left join lookups q on q.lookup_id = i.lookup_id
    )
    select r.source, r.source_row_id, r.source_version_id, r.unit_id,
        r.preprocess_version, r.seller_namespace, r.amazon_scope,
        r.marketplace_name, r.posted_date, r.posted_at, r.currency, r.amount_type, r.route,
            r.reference_id,
        coalesce(r.sku, case when cardinality(r.resolved_skus) = 1 then r.resolved_skus[1] end),
            r.resolved_skus, r.fnsku, r.asin,
        r.base_amount, r.tax_amount, r.base_amount + r.tax_amount, r.quantity, null::numeric,
        case when r.reason is not null then 'DIFFERENCE' when r.route = 'SELBOX' then 'SELBOX'
            else 'COMPANY' end,
        r.selbox_group, r.reason, r.owner, null::uuid, null::uuid, null::uuid, null::numeric,
        'NOT_APPLICABLE'::text, 0::numeric,
        private.company_amount(r.base_amount + r.tax_amount, 0, r.reason is not null),
        case when p_include_dependencies then r.deps end,
        case when p_include_dependencies then r.owners end
    from resolved r;
$$;

-- Every amount of the selected versions, or only those posted within [p_from, p_until), in
-- one marketplace, of the given amount types, reference IDs and sources. The bounds reach
-- the reference calculation, which otherwise resolves every invoice, storage and removal
-- key; a bounded row is identical to the unbounded one.
create function private.calculate_amounts(
    p_source_versions uuid[], p_assignment_versions uuid[],
    p_from date default null, p_until date default null, p_marketplace text default null,
    p_amount_types text[] default null, p_reference_ids text[] default null,
    p_sources text[] default null, p_selbox_only boolean default false,
    p_include_dependencies boolean default true
)
returns setof private.outcome language sql stable as $$
    select * from (
        -- A direct amount names no reference and its source is Finances. The test reads
        -- the arguments alone: tested per row, it misleads the planner about the union.
        select * from private.direct_financial_amounts(p_source_versions, p_assignment_versions)
        where (not p_selbox_only or route = 'SELBOX')
            and p_reference_ids is null and (p_sources is null or 'FINANCES' = any(p_sources))
        union all
        select * from private.indirect_financial_amounts(p_source_versions, p_assignment_versions,
            p_from, p_until, p_marketplace, p_amount_types, p_reference_ids, p_sources,
            p_selbox_only, p_include_dependencies)
    ) f
    where (p_from is null or f.posted_date >= p_from)
        and (p_until is null or f.posted_date < p_until)
        and (p_marketplace is null or f.marketplace_name = p_marketplace)
        and (p_amount_types is null or f.amount_type = any(p_amount_types));
$$;

-- The live company and SelBox outcomes, the rows of the Transactions tab, bounded like
-- calculate_amounts.
create function private.company_outcomes(
    p_from date, p_until date, p_marketplace text, p_amount_types text[],
    p_reference_ids text[] default null, p_sources text[] default null,
    p_selbox_only boolean default false, p_include_dependencies boolean default true
) returns setof private.outcome language sql stable as $$
    select * from private.calculate_amounts(
        null, null, p_from, p_until, p_marketplace, p_amount_types, p_reference_ids, p_sources,
        p_selbox_only, p_include_dependencies
    )
    where outcome in ('COMPANY', 'SELBOX');
$$;

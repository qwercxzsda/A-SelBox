-- Financial review: the measures of one year by marketplace and the records behind one of them.

-- One record of a Financial review month: a difference or a SelBox amount.
create type public.financial_outcome as (
    source text,
    source_row_id uuid,
    source_version_id uuid,
    seller_namespace text,
    amazon_scope text,
    marketplace_name text,
    currency text,
    posted_date date,
    amount_type text,
    outcome text,
    selbox_group text,
    reason text,
    reference_id text,
    sku text,
    skus jsonb,
    fnsku text,
    asin text,
    base_amount numeric,
    tax_amount numeric,
    company_id uuid
);

-- One review measure of a month, marketplace and currency, in long form. FINANCES is the
-- native control: every selected activity amount, independent of its outcome. COMPANY,
-- SELBOX (by group) and DIFFERENCE (by reason) count one per outcome row.
create type public.financial_review_measure as (
    month date, -- noqa: RF04
    marketplace_name text, currency text, measure text, reason text, selbox_group text,
    base_amount numeric, tax_amount numeric, amount_count bigint
);

-- Sum the direct amounts by month, marketplace, route, SKU and SelBox group before their
-- outcome is decided: a direct amount's outcome depends on its route and SKU alone.
create function private.monthly_outcomes(p_from date, p_until date)
returns setof public.financial_review_measure language sql stable as $$
with direct_amounts as (
    select
        h.marketplace_name::text,
        h.currency::text,
        date_trunc('month', h.posted_date::timestamp)::date as month,
        a.route,
        a.sku,
        a.selbox_group::text as selbox_group,
        coalesce(sum(a.amount) filter (where a.amount_part <> 'TAX'), 0) as base_amount,
        coalesce(sum(a.amount) filter (where a.amount_part = 'TAX'), 0) as tax_amount,
        count(*) as amount_count
    from private.selected_finance_headers(null) as h
    inner join private.finances_amounts as a on h.version_id = a.version_id
    where h.is_activity
        and (p_from is null or h.posted_date >= p_from)
        and (p_until is null or h.posted_date < p_until)
    group by 1, 2, 3, 4, 5, 6
),

contributions as (
    select
        a.marketplace_name,
        a.currency,
        a.month,
        m.measure,
        m.reason,
        m.selbox_group,
        a.base_amount,
        a.tax_amount,
        a.amount_count
    from direct_amounts as a
    cross join lateral (
        select private.direct_outcome(a.route, a.sku in (
            select sku from private.current_sku_assignments where company_id is not null
        )) as outcome
    ) as direct
    -- A direct SKU or account amount is also its own outcome. Indirect routes follow below.
    cross join lateral (values
        ('FINANCES', null, null),
        (
            direct.outcome,
            case when direct.outcome = 'DIFFERENCE' then 'NO_ASSIGNMENT' end,
            case when direct.outcome = 'SELBOX' then a.selbox_group end
        )
    ) as m (measure, reason, selbox_group)
    where m.measure is not null
    union all
    select
        marketplace_name,
        currency,
        date_trunc('month', posted_date::timestamp)::date as month,
        outcome as measure,
        case when outcome = 'DIFFERENCE' then reason end as reason,
        case when outcome = 'SELBOX' then selbox_group end as selbox_group,
        base_amount,
        tax_amount,
        1 as amount_count
    from private.indirect_financial_amounts(null, null, p_from, p_until, null,
        p_include_dependencies => false)
)

select
    month,
    marketplace_name,
    currency,
    measure,
    reason,
    selbox_group,
    sum(base_amount) as base_amount,
    sum(tax_amount) as tax_amount,
    sum(amount_count)::bigint as amount_count
from contributions
group by 1, 2, 3, 4, 5, 6;
$$;

-- One year of review measures by marketplace, summed across seller accounts and regions.
-- One read serves the All marketplaces page, every marketplace page and the select.
create function private.financial_review_months(p_year integer)
returns setof public.financial_review_measure
language plpgsql stable security definer set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
declare
    year_start date;
begin
    perform private.require_administrator();
    if p_year is null or p_year not between 1 and 9999 then
        raise exception 'Choose a calendar year' using errcode = '22023';
    end if;
    year_start := make_date(p_year, 1, 1);
    return query
    select o.* from private.monthly_outcomes(
        year_start, (year_start + interval '1 year')::date
    ) as o
    order by o.marketplace_name collate "C", o.month, o.currency collate "C",
        o.measure collate "C", o.reason collate "C", o.selbox_group collate "C";
end;
$$;

create function public.financial_review_months(p_year integer)
returns setof public.financial_review_measure
language sql stable security invoker set search_path = '' as $$
    select * from private.financial_review_months(p_year);
$$;

-- The month drawer lists one marketplace-month of differences or SelBox types, of the chosen
-- reasons or groups (null is all). Every filter applies before the ordered page, so its row
-- count equals the months RPC's amount_count summed over the same outcome, reasons and groups.
-- An empty list, or an unknown or null code, fails instead of reading nothing.
create function private.financial_outcome_page(
    p_outcome text, p_month date, p_marketplace text, p_reasons text[],
    p_selbox_groups text[], p_limit integer, p_offset bigint
) returns setof public.financial_outcome
language plpgsql stable security definer set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
declare
    invalid_scope constant text := 'Invalid financial review scope';
begin
    perform private.require_administrator();
    perform private.validate_page_bounds(p_limit, p_offset);
    perform private.require_value(p_marketplace, 'public.marketplace_name',
        'Unknown review marketplace');
    perform private.require_value(p_month::text, 'private.month_start', invalid_scope);
    if p_outcome is null or p_outcome not in ('DIFFERENCE', 'SELBOX')
        or (p_reasons is not null and p_outcome <> 'DIFFERENCE')
        or (p_selbox_groups is not null and p_outcome <> 'SELBOX')
        or cardinality(p_reasons) = 0 or cardinality(p_selbox_groups) = 0 then
        raise exception '%', invalid_scope using errcode = '22023';
    end if;
    perform private.require_value(code, 'private.difference_reason', invalid_scope)
    from unnest(p_reasons) as code;
    perform private.require_value(code, 'private.selbox_group', invalid_scope)
    from unnest(p_selbox_groups) as code;
    return query
    select f.source, f.source_row_id, f.source_version_id, f.seller_namespace, f.amazon_scope,
        f.marketplace_name, f.currency, f.posted_date, f.amount_type, f.outcome, f.selbox_group,
        f.reason, f.reference_id, f.sku, to_jsonb(f.skus), f.fnsku, f.asin, f.base_amount,
        f.tax_amount, f.company_id
    from private.calculate_amounts(
        null, null, p_month, (p_month + interval '1 month')::date, p_marketplace,
        p_selbox_only => p_outcome = 'SELBOX', p_include_dependencies => false
    ) as f
    where f.outcome = p_outcome
        and (p_reasons is null or f.reason = any(p_reasons))
        and (p_selbox_groups is null or f.selbox_group = any(p_selbox_groups))
    order by f.posted_date desc, f.source_row_id, f.reason
    limit p_limit offset p_offset;
end;
$$;

create function public.financial_outcome_page(
    p_outcome text, p_month date, p_marketplace text, p_reasons text[] default null,
    p_selbox_groups text[] default null, p_limit integer default 50, p_offset bigint default 0
) returns setof public.financial_outcome
language sql stable security invoker set search_path = '' as $$
    select * from private.financial_outcome_page(
        p_outcome, p_month, p_marketplace, p_reasons, p_selbox_groups, p_limit, p_offset
    );
$$;

-- Current activity charges behind the document comparison, across posting months.
create function private.financial_document_charges(p_source_row_id uuid, p_source_version_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
declare
    anchor record;
begin
    perform private.require_administrator();
    select h.seller_namespace, h.amazon_scope, a.route, h.currency, a.reference_id,
        private.document_unit_key(a.route, a.reference_id, a.covered_month) as ref_key,
        private.document_marketplace_key(a.route, h.marketplace_name) as marketplace_key
    into anchor
    from private.finances_amounts a
    join private.selected_finance_headers(null) h using (version_id)
    where a.id = p_source_row_id and a.version_id = p_source_version_id and h.is_activity;

    if anchor.ref_key is null then
        return 'null'::jsonb;
    end if;

    return (
        select jsonb_build_object('currency', anchor.currency, 'charge_count', count(*)::text,
            'base_amount', coalesce(sum(a.amount) filter (where a.amount_part <> 'TAX'), 0)::text,
            'tax_amount', coalesce(sum(a.amount) filter (where a.amount_part = 'TAX'), 0)::text)
        from private.finances_amounts a
        join private.selected_finance_headers(null) h using (version_id)
        where h.is_activity and h.seller_namespace = anchor.seller_namespace
            and h.amazon_scope = anchor.amazon_scope and h.currency = anchor.currency
            -- Name the partial index of indirect amounts and, for an invoice or removal
            -- order, the index on the reference ID.
            and a.route = anchor.route and a.route not in ('SKU', 'SELBOX')
            and (anchor.reference_id is null or a.reference_id = anchor.reference_id)
            and private.document_unit_key(a.route, a.reference_id, a.covered_month)
                collate "default" = anchor.ref_key
            and private.document_marketplace_key(a.route, h.marketplace_name)
                = anchor.marketplace_key
    );
end;
$$;

create function public.financial_document_charges(p_source_row_id uuid, p_source_version_id uuid)
returns jsonb
language sql stable security invoker set search_path = '' as $$
    select private.financial_document_charges(p_source_row_id, p_source_version_id);
$$;

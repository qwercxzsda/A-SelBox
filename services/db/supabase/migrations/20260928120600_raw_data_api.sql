-- The Raw data tab: the current invoices and warehouse reports, the raw Finances page and
-- count, and one source row or Amazon transaction.
-- noqa: disable=AM04

-- Raw data: the current version of each advertising invoice and warehouse report,
-- as Amazon gave it, for administrators. Invoker security keeps the source RLS; the
-- explicit gate gives members an empty result. processed_at is when SelBox last
-- observed the current version. An invoice's line_count is its version's row count.

create view public.current_ad_invoices with (security_invoker = true) as
select
    i.version_id as id,
    u.seller_namespace,
    u.amazon_scope,
    i.version_id,
    b.created_at as processed_at,
    i.invoice_id,
    i.profile_id,
    i.marketplace_name,
    i.invoice_status,
    i.invoice_date,
    i.from_date,
    i.to_date,
    i.currency,
    i.amount_due,
    i.tax_amount_due,
    i.tax_name,
    i.tax_country,
    i.tax_rate_stated,
    i.tax_rate_percent,
    v.row_count as line_count
from private.ad_invoices as i
inner join private.source_unit_versions as v on i.version_id = v.id
inner join private.source_units as u on i.version_id = u.current_version_id
inner join private.source_preprocess_batches as b on u.current_batch_id = b.id
where (select private.is_administrator());

-- Lines carry their invoice's currency. The drawer reads one invoice by version_id.
create view public.current_ad_invoice_lines with (security_invoker = true) as
select
    l.id,
    l.version_id,
    l.line_number,
    l.line_kind,
    l.adjustment_kind,
    l.campaign_id,
    l.campaign_aid,
    l.campaign_name,
    l.ad_program,
    l.description,
    i.currency,
    l.cost_amount,
    l.base_amount,
    l.tax_amount
from private.ad_invoice_lines as l
inner join private.ad_invoices as i on l.version_id = i.version_id
inner join private.source_units as u on i.version_id = u.current_version_id
where (select private.is_administrator());

create view public.current_storage_rows with (security_invoker = true) as
select
    r.id,
    u.seller_namespace,
    u.amazon_scope,
    r.version_id,
    b.created_at as processed_at,
    r.row_number,
    r.month_of_charge,
    r.marketplace_name,
    r.country_code,
    r.fulfillment_center,
    r.fnsku,
    r.asin,
    r.average_quantity_on_hand,
    r.product_size_tier,
    r.estimated_total_item_volume,
    r.volume_units,
    r.storage_rate,
    r.base_rate,
    r.utilization_surcharge_rate,
    r.storage_utilization_ratio,
    r.est_vol_for_sus,
    r.est_base_msf,
    r.est_sus,
    r.currency,
    r.fee_amount,
    r.base_amount,
    r.tax_amount,
    r.ledger_first_month,
    r.ledger_last_month
from private.storage_rows as r
inner join private.source_units as u on r.version_id = u.current_version_id
inner join private.source_preprocess_batches as b on u.current_batch_id = b.id
where (select private.is_administrator());

create view public.current_aged_storage_rows with (security_invoker = true) as
select
    r.id,
    u.seller_namespace,
    u.amazon_scope,
    r.version_id,
    b.created_at as processed_at,
    r.row_number,
    r.snapshot_at,
    r.snapshot_month,
    r.marketplace_name,
    r.country_code,
    r.fnsku,
    r.asin,
    r.sku_printed,
    r.condition, -- noqa: RF04
    r.age_tier,
    r.quantity_charged,
    r.currency,
    r.fee_amount,
    r.base_amount,
    r.tax_amount,
    r.ledger_first_month,
    r.ledger_last_month
from private.aged_storage_rows as r
inner join private.source_units as u on r.version_id = u.current_version_id
inner join private.source_preprocess_batches as b on u.current_batch_id = b.id
where (select private.is_administrator());

-- Amazon gives no marketplace for a removal order. request_date, the UTC day of
-- requested_at, stays beside it as in the frontend contract.
create view public.current_removal_order_rows with (security_invoker = true) as
select -- noqa: ST06
    r.id,
    u.seller_namespace,
    u.amazon_scope,
    r.version_id,
    b.created_at as processed_at,
    r.row_number,
    r.removal_order_id,
    r.requested_at,
    (r.requested_at at time zone 'UTC')::date as request_date,
    r.last_updated_at,
    r.order_type,
    r.order_status,
    r.fnsku,
    r.sku_printed,
    r.disposition,
    r.requested_quantity,
    r.cancelled_quantity,
    r.disposed_quantity,
    r.shipped_quantity,
    r.in_process_quantity,
    r.currency,
    r.fee_amount,
    r.base_amount,
    r.tax_amount,
    r.ledger_first_month,
    r.ledger_last_month
from private.removal_order_rows as r
inner join private.source_units as u on r.version_id = u.current_version_id
inner join private.source_preprocess_batches as b on u.current_batch_id = b.id
where (select private.is_administrator());

-- Raw Finances: one row per immutable amount, with the observation that located it: the
-- batch, and the document and record of the answer in which the batch found the unit.
-- The source tables' policies keep it to administrators.
create view private.finances_amount_records with (security_invoker = true) as
select
    d.*,
    observation.batch_id,
    observation.preprocess_version,
    observation.document_number,
    observation.record_number
from private.finances_amount_details as d
inner join lateral (
    select
        m.batch_id,
        p.preprocess_version,
        m.document_number,
        m.record_number
    from private.source_batch_units as m
    inner join private.source_preprocess_batches as p on m.batch_id = p.id
    where m.version_id = d.version_id
    order by (m.batch_id = d.current_batch_id) desc, p.created_at desc, p.id desc limit 1
) as observation on true;

-- The raw Finances amounts a filter selects. Each amount references one header, so
-- PostgreSQL can skip the left join when a count filters amounts only.
create function private.filtered_finances_amounts(p_filter private.transaction_filter)
returns table (id uuid, posted_at timestamptz, amount numeric)
language sql stable security invoker as $$
    select a.id::uuid, t.posted_at, a.amount::numeric
    from private.finances_amounts a left join private.finances_transactions t using(version_id)
    where private.matches_transaction(p_filter, t.posted_at, null, a.sku, t.marketplace_name,
        'FINANCES', a.amount_type, t.currency, a.fee_base, a.reference_id);
$$;

create function public.source_transaction_count(p_filter jsonb default '{}') returns text
language plpgsql stable security invoker
set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
declare
    filter private.transaction_filter;
begin
    perform private.require_administrator();
    filter := private.transaction_filter(p_filter);
    -- Without a filter on amounts the transactions answer: each states its amount_count.
    if filter.skus is null and filter.amount_types is null and filter.fee_applicable is null
        and filter.reference_ids is null
        and filter.search_skus is null and filter.search_amount_types is null
        and filter.search_marketplaces is null and filter.search_sources is null then
        return (
            select coalesce(sum(t.amount_count), 0)::text from private.finances_transactions t
            where private.matches_transaction(filter, t.posted_at, null, null,
                t.marketplace_name, 'FINANCES', null, t.currency, null, null)
        );
    end if;
    return (select count(*)::text from private.filtered_finances_amounts(filter));
end;
$$;

-- Raw data: the Finances amounts as preprocessing stored them, for administrators. A page
-- selects its amounts first and reads their records only for the rows it returns.
create function public.source_transaction_page(
    p_filter jsonb default '{}', p_limit integer default 25, p_offset bigint default 0,
    p_order_by text default 'date', p_direction text default 'desc'
) returns jsonb language plpgsql stable security invoker
set search_path = '' set plan_cache_mode = 'force_custom_plan' as $$
declare
    filter private.transaction_filter;
    sort_field text;
    ordering text;
    result jsonb;
begin
    perform private.require_administrator();
    perform private.validate_page_bounds(p_limit, p_offset);
    if p_order_by is null or p_order_by not in ('date', 'amount')
        or p_direction is null or p_direction not in ('asc', 'desc') then
        raise exception 'Invalid page options' using errcode = '22023';
    end if;
    filter := private.transaction_filter(p_filter);
    sort_field := case p_order_by when 'amount' then 'amount' else 'posted_at' end;
    ordering := format('%I %s, id %s', sort_field, p_direction,
        case when p_order_by = 'date' then p_direction else 'asc' end);
    execute format($query$
        with candidates as %1$s (
            select id, posted_at, amount from private.filtered_finances_amounts($1) %2$s
        ), page as materialized (
            select * from candidates where posted_at is not null
            order by %3$s limit $2 offset $3
        ), result_rows as (
            select p.*, private.jsonb_text_values(to_jsonb(r))
                || jsonb_build_object('posted_at', private.utc_text(p.posted_at)) as payload
            from page p join private.finances_amount_records r on r.id = p.id
        )
        select case when $4 and (select count(*) from candidates) > 10000 then null::jsonb
            else jsonb_build_object(
                'rows', coalesce((select jsonb_agg(payload order by %3$s) from result_rows), '[]')
            ) end
    $query$,
        case when p_order_by = 'amount' then 'materialized' else 'not materialized' end,
        case when p_order_by = 'amount' then 'limit 10001' else '' end,
        ordering)
    into result using filter, p_limit, p_offset, p_order_by = 'amount';
    if result is null then
        raise exception 'Amount ordering exceeds the row limit' using errcode = '22023',
            detail = '{"code":"AMOUNT_ORDER_LIMIT","limit":10000}';
    end if;
    return result;
end;
$$;

-- One source row by its ID and version, whether or not the version is current. Every
-- value is text; the row's instant is exact UTC text: posted_at of a Finances amount, the
-- version's created_at of an invoice line or report row.
create function public.financial_source_record(p_source text, p_row_id uuid, p_version_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare source_record jsonb;
begin
    perform private.require_administrator();
    if p_source is null or p_source not in ('FINANCES', 'AD_INVOICE', 'STORAGE', 'AGED_STORAGE',
        'REMOVAL_ORDER') or p_row_id is null or p_version_id is null then
        raise exception 'A valid source row and version are required'
            using errcode = '22023'; end if;
    if p_source = 'FINANCES' then
        select private.jsonb_text_values(to_jsonb(r))
            || jsonb_build_object('posted_at', private.utc_text(r.posted_at))
        into source_record from private.finances_amount_records r
        where r.id = p_row_id and r.version_id = p_version_id;
    else
        -- Drilldown shows the source's sign, identifiers and printed values.
        execute format($record$
            select private.jsonb_text_values(to_jsonb(m)) || jsonb_build_object(
                'source', v.source, 'unit_key', u.unit_key,
                'created_at', private.utc_text(v.created_at)
            )
            from %s m
            join private.source_unit_versions v on v.id = m.version_id
            join private.source_units u on u.id = v.unit_id
            where m.id = $1 and m.version_id = $2 and v.source = $3
        $record$, private.unit_row_table(p_source))
        into source_record using p_row_id, p_version_id, p_source;
    end if;
    return source_record;
end;
$$;

-- Amounts across retained versions, by exact Amazon transaction ID or customer order ID.
create function public.financial_source_transaction_lookup(
    p_amazon_id text, p_limit integer default 25, p_offset bigint default 0
)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
    perform private.require_administrator();
    perform private.validate_page_bounds(p_limit, p_offset, 100);
    if p_amazon_id is null or length(btrim(p_amazon_id)) = 0
        or length(p_amazon_id) > 512 then
        raise exception 'A valid exact Amazon transaction or order ID is required'
            using errcode = '22023'; end if;
    return (
        with matching_versions as (
            select v.id from private.source_units u
            join private.source_unit_versions v on v.unit_id = u.id
            where u.unit_key = p_amazon_id and u.source = 'FINANCES'
            union
            select t.version_id from private.finances_transactions t
            where t.customer_order_id = p_amazon_id
        ), page as materialized (
            select a.id from matching_versions v
            join private.finances_amounts a on a.version_id = v.id
            order by a.id limit p_limit offset p_offset
        )
        select jsonb_build_object('rows', coalesce(jsonb_agg(
            private.jsonb_text_values(to_jsonb(r))
            || jsonb_build_object('posted_at', private.utc_text(r.posted_at))
            order by r.id
        ), '[]'::jsonb))
        from page p join private.finances_amount_records r on r.id = p.id
    );
end;
$$;

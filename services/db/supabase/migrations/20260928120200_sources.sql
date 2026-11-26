-- Sources: acquisitions, preprocessing batches, units with their immutable versions, the rows
-- of each source and Amazon's reference records; their integrity triggers, the archive
-- bucket, the administrator policies and the views over the current versions.

-- What Amazon gave, each answer kept as immutable versions of the unit it describes.
create table private.source_acquisitions (
    id public.local_uuid primary key default private.uuid7(),
    source private.amazon_source not null, -- noqa: RF04
    seller_namespace private.nonblank not null,
    amazon_scope private.nonblank not null,

    api_version text,
    marketplace_ids text[],
    asked_from timestamptz check (isfinite(asked_from)),
    asked_until timestamptz check (isfinite(asked_until) and asked_until > asked_from),
    asked_id private.nonblank,

    reconciliation_start_date date check (isfinite(reconciliation_start_date)),
    reconciliation_end_date date check (isfinite(reconciliation_end_date)),

    result text not null check (result in ('ROWS', 'EMPTY', 'UNKNOWN_ID')),
    capture_started_at timestamptz not null,
    downloaded_at timestamptz not null check (downloaded_at >= capture_started_at),
    api_metadata jsonb not null check (jsonb_typeof(api_metadata) = 'object'),
    documents jsonb not null check (
        jsonb_typeof(documents) = 'array' and jsonb_array_length(documents) > 0
    ),
    created_at timestamptz not null default now(),
    -- An invoice, campaign, promotion or shipment is asked by its ID; every other source by period.
    check (
        (source in ('AD_INVOICE', 'CAMPAIGN', 'PROMOTION', 'SHIPMENT')) = (asked_id is not null)
        and (asked_id is null) = (asked_from is not null)
    ),
    check ((reconciliation_start_date is null) = (reconciliation_end_date is null)),
    check (reconciliation_end_date >= reconciliation_start_date),
    check (source = 'FINANCES' or reconciliation_start_date is null),
    check (result <> 'UNKNOWN_ID' or asked_id is not null)
);

create table private.source_preprocess_batches (
    id public.local_uuid primary key default private.uuid7(),
    acquisition_id public.local_uuid not null references private.source_acquisitions (id),
    preprocess_version private.nonblank not null,
    unit_count integer not null check (unit_count >= 0),
    row_count integer not null check (row_count >= 0),
    created_at timestamptz not null default now()
);
create index source_batches_acquisition_idx on private.source_preprocess_batches (acquisition_id);

create table private.source_units (
    id public.local_uuid primary key default private.uuid7(),
    source private.amazon_source not null check ( -- noqa: RF04
        source in (
            'FINANCES', 'AD_INVOICE', 'STORAGE', 'AGED_STORAGE', 'REMOVAL_ORDER', 'INVENTORY_LEDGER'
        )
    ),
    seller_namespace private.nonblank not null,
    amazon_scope private.nonblank not null,
    unit_key private.nonblank not null,
    -- A unit is written together with its first version and always has a current observation.
    current_version_id public.local_uuid not null,
    current_batch_id public.local_uuid not null,
    created_at timestamptz not null default now(),
    unique (unit_key, source, seller_namespace, amazon_scope),
    unique (id, source)
);

-- The natural key also serves exact native-ID lookups. Account refreshes
-- scan this much smaller index of repeated regional scopes.
create index source_units_account_idx on private.source_units (
    source, seller_namespace, amazon_scope
);

create table private.source_unit_versions (
    id public.local_uuid primary key default private.uuid7(),
    unit_id public.local_uuid not null,
    source private.amazon_source not null, -- noqa: RF04
    content_sha256 bytea not null constraint source_versions_digest_length
    check (octet_length(content_sha256) = 32),
    row_count integer not null check (row_count >= 0),
    created_at timestamptz not null default now(),
    foreign key (unit_id, source) references private.source_units (id, source),
    unique (unit_id, id),
    unique (unit_id, content_sha256),
    unique (id, source)
);

create table private.source_batch_units (
    batch_id public.local_uuid not null references private.source_preprocess_batches (id),
    unit_id public.local_uuid not null,
    version_id public.local_uuid not null,
    document_number integer not null check (document_number > 0),
    record_number integer not null check (record_number > 0),
    primary key (batch_id, unit_id),
    unique (batch_id, version_id),
    foreign key (unit_id, version_id) references private.source_unit_versions (unit_id, id)
);
create index source_batch_units_version_idx on private.source_batch_units (version_id);
-- A version has one permanent unit. Select a version of this unit and a batch
-- that observed that same version. Both checks can wait for publication to finish.
alter table private.source_units add constraint source_units_current_version
foreign key (id, current_version_id) references private.source_unit_versions (unit_id, id)
deferrable initially deferred;
alter table private.source_units add constraint source_units_current_observation
foreign key (current_batch_id, current_version_id)
references private.source_batch_units (batch_id, version_id)
deferrable initially deferred;
create index source_units_current_version_idx on private.source_units (current_version_id);

create table private.finances_transactions (
    version_id public.local_uuid primary key,
    source private.amazon_source not null default 'FINANCES' -- noqa: RF04
    check (source = 'FINANCES'),
    posted_at timestamptz not null check (isfinite(posted_at)),
    posted_date date not null check (isfinite(posted_date)),
    marketplace_id private.nonblank not null,
    marketplace_name public.marketplace_name not null,
    account_type private.nonblank not null,
    transaction_type private.nonblank not null,
    transaction_status text not null check (
        transaction_status in ('DEFERRED', 'DEFERRED_RELEASED', 'RELEASED')
    ),
    deferred_transaction_id private.nonblank,
    release_transaction_id private.nonblank,
    is_activity boolean not null,

    customer_order_id private.nonblank,
    total_amount private.exact_numeric not null,
    currency private.currency_code not null,
    -- Equal to the version's row_count (checked at publication). It is kept here so that a
    -- count by date and marketplace sums transactions without reading their amounts.
    amount_count integer not null check (amount_count >= 0),
    foreign key (version_id, source) references private.source_unit_versions (id, source)
);
create index finances_transactions_month_idx
on private.finances_transactions (posted_date, marketplace_name);
create index finances_transactions_customer_order_idx
on private.finances_transactions (customer_order_id) where customer_order_id is not null;
-- Chronological pages seek the requested edge by posting instant, alone or per marketplace.
create index finances_transactions_posted_at_idx on private.finances_transactions (posted_at);
create index finances_transactions_marketplace_posted_at_idx
on private.finances_transactions (marketplace_name, posted_at);

create table private.finances_amounts (
    id public.local_uuid primary key default private.uuid7(),
    version_id public.local_uuid not null references private.finances_transactions (version_id),
    amount_number integer not null check (amount_number > 0),
    item_index integer not null check (item_index >= 0),
    breakdown_path text[] not null check (array_position(breakdown_path, null) is null),
    breakdown_indexes integer[] not null check (array_position(breakdown_indexes, null) is null),
    amount_type private.nonblank not null,
    amount_part private.amount_part not null,
    route private.finances_route not null,
    selbox_group private.selbox_group,
    amount private.exact_numeric not null,
    quantity private.exact_numeric,
    fee_base private.exact_numeric,

    sku private.nonblank,
    fnsku private.nonblank,
    asin private.nonblank,

    reference_id private.nonblank,
    covered_month private.month_start,
    ledger_first_month private.month_start,
    ledger_last_month private.month_start,
    unique (version_id, amount_number),
    check (route <> 'SKU' or sku is not null),
    check (route <> 'FNSKU' or fnsku is not null),
    check (route <> 'ASIN' or asin is not null),
    check ((route in ('FNSKU', 'ASIN')) = (ledger_first_month is not null)),
    check ((ledger_first_month is null) = (ledger_last_month is null)),
    check (ledger_first_month <= ledger_last_month),
    check ((route in ('STORAGE', 'AGED_STORAGE')) = (covered_month is not null)),

    check (
        reference_id is null
        or route in ('PROMOTION', 'SHIPMENT', 'CUSTOMER_ORDER', 'AD_INVOICE', 'REMOVAL_ORDER')
    ),
    check (route <> 'CUSTOMER_ORDER' or reference_id is not null),
    check ((route = 'SELBOX') = (selbox_group is not null)),
    check (fee_base is null or route = 'SKU')
)
-- Rows are only ever inserted. Vacuum after every 20,000 of them, not after a fifth of the
-- table: until then no new page is all-visible, and the index-only scans of counts and of
-- the fee editor fetch every new row from the table.
with (autovacuum_vacuum_insert_scale_factor = 0, autovacuum_vacuum_insert_threshold = 20000);
create index finances_amounts_reference_idx on private.finances_amounts (reference_id, route)
where reference_id is not null;
-- Seek to the next distinct seller SKU, then check its transaction for activity.
create index finances_amounts_sku_idx on private.finances_amounts (sku)
where sku is not null;
-- Only commission-bearing amounts contribute required dates to the fee editor.
create index finances_amounts_fee_sku_idx on private.finances_amounts (sku, version_id)
where fee_base is not null;

-- Scoped counts read the SKU and route for each selected transaction version.
create index finances_amounts_direct_scope_idx on private.finances_amounts (version_id, sku, route)
where route in ('SKU', 'SELBOX');

-- Only charges routed through another identifier need reference matching.
create index finances_amounts_indirect_idx on private.finances_amounts (version_id)
where route not in ('SKU', 'SELBOX');
-- Supports type filters alone and their intersection with an exact seller SKU.
create index finances_amounts_type_idx on private.finances_amounts (amount_type, sku);

create table private.ad_invoices (
    version_id public.local_uuid primary key,
    source private.amazon_source not null default 'AD_INVOICE' -- noqa: RF04
    check (source = 'AD_INVOICE'),
    invoice_id private.nonblank not null,
    profile_id private.nonblank not null,
    marketplace_name public.marketplace_name not null,
    -- The statuses observed in Amazon Ads invoices; preprocessing rejects others.
    invoice_status text not null check (invoice_status in ('PAID_IN_FULL')),
    invoice_date date not null,
    from_date date not null,
    to_date date not null check (to_date >= from_date),
    currency private.currency_code not null,
    amount_due private.exact_numeric not null,
    tax_amount_due private.exact_numeric not null,
    tax_name text,
    tax_country text,
    tax_rate_stated private.exact_numeric not null,
    tax_rate_percent numeric not null check (tax_rate_percent >= 0 and tax_rate_percent <= 100),
    foreign key (version_id, source) references private.source_unit_versions (id, source)
);

create table private.ad_invoice_lines (
    id public.local_uuid primary key default private.uuid7(),
    version_id public.local_uuid not null references private.ad_invoices (version_id),
    line_number integer not null check (line_number > 0),

    line_kind text not null check (
        line_kind in ('CAMPAIGN', 'CAMPAIGN_ADJUSTMENT', 'ACCOUNT_ADJUSTMENT')
    ),
    -- The adjustments and promotions observed on Amazon Ads invoices; preprocessing
    -- rejects others.
    adjustment_kind text check (adjustment_kind in (
        'OVER_DELIVERY_AGAINST_CAMPAIGN', 'OVER_DELIVERY_CLICK_CREDITS', 'ROUNDING',
        'OVERCHARGE_REFUND', 'CARRIED_FORWARD', 'REGULATORY_FEE_REFUND',
        'SERVICE_DISRUPTION_CLICK_CREDITS'
    )),

    campaign_id private.nonblank,
    campaign_aid private.nonblank,
    campaign_name text,
    ad_program private.ad_program,
    description text,
    cost_amount private.exact_numeric not null,
    base_amount private.exact_numeric not null,
    tax_amount private.exact_numeric not null,
    unique (version_id, line_number),
    check ((line_kind = 'ACCOUNT_ADJUSTMENT') = (campaign_id is null)),
    check ((line_kind = 'CAMPAIGN') = (adjustment_kind is null)),
    check ((line_kind = 'CAMPAIGN') = (ad_program is not null)),
    check (
        (line_kind = 'CAMPAIGN_ADJUSTMENT')
        = (adjustment_kind is not distinct from 'OVER_DELIVERY_AGAINST_CAMPAIGN')
    )
);

create table private.storage_rows (
    id public.local_uuid primary key default private.uuid7(),
    version_id public.local_uuid not null,
    source private.amazon_source not null default 'STORAGE' -- noqa: RF04
    check (source = 'STORAGE'),
    row_number integer not null check (row_number > 0),
    month_of_charge private.month_start not null,
    country_code private.nonblank not null,
    fulfillment_center text,
    fnsku private.nonblank not null,
    asin private.nonblank not null,
    -- Amazon's figures behind the fee, with Amazon's column names. A report states
    -- either one storage_rate or a base_rate with a utilization_surcharge_rate.
    average_quantity_on_hand private.exact_numeric not null check (average_quantity_on_hand >= 0),
    product_size_tier private.nonblank not null,
    estimated_total_item_volume private.exact_numeric not null check (
        estimated_total_item_volume >= 0
    ),
    volume_units text not null check (volume_units in ('cubic feet', 'cubic meters')),
    storage_rate private.exact_numeric check (storage_rate >= 0),
    base_rate private.exact_numeric check (base_rate >= 0),
    utilization_surcharge_rate private.exact_numeric check (utilization_surcharge_rate >= 0),
    -- A two-rate report also states the storage utilization ratio in weeks (a decimal, or '>52')
    -- and splits the fee: the volume the surcharge applies to, the base fee and the surcharge.
    storage_utilization_ratio text check (storage_utilization_ratio ~ '^(>52|[0-9]+(\.[0-9]+)?)$'),
    est_vol_for_sus private.exact_numeric check (est_vol_for_sus >= 0),
    est_base_msf private.exact_numeric check (est_base_msf >= 0),
    est_sus private.exact_numeric check (est_sus >= 0),
    currency private.currency_code not null,
    fee_amount private.exact_numeric not null,
    marketplace_name public.marketplace_name not null,
    base_amount private.exact_numeric not null,
    tax_amount private.exact_numeric not null,
    ledger_first_month private.month_start not null,
    ledger_last_month private.month_start not null check (ledger_last_month >= ledger_first_month),
    unique (version_id, row_number),
    foreign key (version_id, source) references private.source_unit_versions (id, source),
    check ((base_rate is null) = (utilization_surcharge_rate is null)),
    check ((storage_rate is null) = (base_rate is not null)),
    check (
        num_nulls(storage_utilization_ratio, est_vol_for_sus, est_base_msf, est_sus)
        = case when base_rate is null then 4 else 0 end
    ),
    check (abs(est_base_msf + est_sus - fee_amount) <= 0.0001)
);

create table private.aged_storage_rows (
    id public.local_uuid primary key default private.uuid7(),
    version_id public.local_uuid not null,
    source private.amazon_source not null default 'AGED_STORAGE' -- noqa: RF04
    check (source = 'AGED_STORAGE'),
    row_number integer not null check (row_number > 0),
    snapshot_at timestamptz not null check (isfinite(snapshot_at)),
    snapshot_month private.month_start not null,
    country_code private.nonblank not null,
    fnsku private.nonblank not null,
    asin private.nonblank not null,
    sku_printed text,
    condition text,
    age_tier text,
    quantity_charged private.exact_numeric,
    currency private.currency_code not null,
    fee_amount private.exact_numeric not null,
    marketplace_name public.marketplace_name not null,
    base_amount private.exact_numeric not null,
    tax_amount private.exact_numeric not null,
    ledger_first_month private.month_start not null,
    ledger_last_month private.month_start not null check (ledger_last_month >= ledger_first_month),
    unique (version_id, row_number),
    foreign key (version_id, source) references private.source_unit_versions (id, source)
);

create table private.removal_order_rows (
    id public.local_uuid primary key default private.uuid7(),
    version_id public.local_uuid not null,
    source private.amazon_source not null default 'REMOVAL_ORDER' -- noqa: RF04
    check (source = 'REMOVAL_ORDER'),
    row_number integer not null check (row_number > 0),
    removal_order_id private.nonblank not null,
    requested_at timestamptz not null check (isfinite(requested_at)),
    last_updated_at timestamptz not null check (isfinite(last_updated_at)),
    order_type text not null check (order_type in ('Disposal', 'Return', 'Liquidations')),
    order_status private.nonblank not null,
    fnsku private.nonblank not null,
    sku_printed text,
    disposition text,
    requested_quantity private.exact_numeric,
    cancelled_quantity private.exact_numeric,
    disposed_quantity private.exact_numeric,
    shipped_quantity private.exact_numeric,
    in_process_quantity private.exact_numeric,
    currency private.currency_code,
    fee_amount private.exact_numeric,
    base_amount private.exact_numeric,
    tax_amount private.exact_numeric,
    ledger_first_month private.month_start not null,
    ledger_last_month private.month_start not null check (ledger_last_month >= ledger_first_month),
    unique (version_id, row_number),
    foreign key (version_id, source) references private.source_unit_versions (id, source),
    check (last_updated_at >= requested_at),
    -- Amazon fills disposed_quantity for a Disposal and shipped_quantity for a Return or a
    -- Liquidations order, and leaves the other blank.
    check (
        (order_type = 'Disposal') = (disposed_quantity is not null)
        and (order_type = 'Disposal') = (shipped_quantity is null)
    ),
    check (
        coalesce(fee_amount, 0) = 0
        or (currency is not null and base_amount is not null and tax_amount is not null)
    )
);

create table private.inventory_ledger_rows (
    id public.local_uuid primary key default private.uuid7(),
    version_id public.local_uuid not null,
    source private.amazon_source not null default 'INVENTORY_LEDGER' check ( -- noqa: RF04
        source = 'INVENTORY_LEDGER'
    ),
    row_number integer not null check (row_number > 0),
    month private.month_start not null, -- noqa: RF04
    fnsku private.nonblank not null,
    sku private.nonblank not null,
    asin private.nonblank not null,
    disposition text,
    country_code text,
    unique (version_id, row_number),
    foreign key (version_id, source) references private.source_unit_versions (id, source)
);

-- The table that holds the rows of a unit version, by source.
create function private.unit_row_table(p_source text) returns regclass
language sql immutable parallel safe
return case p_source
    when 'FINANCES' then 'private.finances_amounts'::regclass
    when 'AD_INVOICE' then 'private.ad_invoice_lines'::regclass
    when 'STORAGE' then 'private.storage_rows'::regclass
    when 'AGED_STORAGE' then 'private.aged_storage_rows'::regclass
    when 'REMOVAL_ORDER' then 'private.removal_order_rows'::regclass
    when 'INVENTORY_LEDGER' then 'private.inventory_ledger_rows'::regclass
end;

-- What Amazon states about a campaign, a promotion or an inbound shipment, and the products
-- it lists for it. The records suggest assignments and carry no money. They are not
-- versioned: a newer answer replaces the record and its products.
create table private.reference_records (
    id public.local_uuid primary key default private.uuid7(),
    kind public.assignment_kind not null check (kind <> 'SKU'),
    seller_namespace private.nonblank not null,
    amazon_scope private.nonblank not null,
    native_id private.nonblank not null,
    -- Amazon names the marketplace of a campaign and of a promotion, and none for a shipment.
    marketplace_name public.marketplace_name,
    -- Amazon's descriptive fields, under Amazon's own field names.
    attributes jsonb not null check (jsonb_typeof(attributes) = 'object'),
    -- The preprocessing that wrote the record; its created_at is the record's.
    batch_id public.local_uuid not null references private.source_preprocess_batches (id),
    unique (kind, seller_namespace, amazon_scope, native_id),
    check ((kind = 'SHIPMENT') = (marketplace_name is null))
);

create table private.reference_products (
    record_id public.local_uuid not null references private.reference_records (id)
    on delete cascade,
    product_number integer not null check (product_number > 0),
    sku private.nonblank,
    asin private.nonblank,
    fnsku private.nonblank,
    primary key (record_id, product_number),
    check (sku is not null or asin is not null)
);

-- Source records are evidence: even trusted SQL cannot rewrite them.
do $$
declare table_name text;
begin
    foreach table_name in array array[
        'private.source_acquisitions', 'private.source_preprocess_batches',
        'private.source_unit_versions', 'private.source_batch_units',
        'private.finances_transactions', 'private.finances_amounts', 'private.ad_invoices',
        'private.ad_invoice_lines', 'private.storage_rows', 'private.aged_storage_rows',
        'private.removal_order_rows', 'private.inventory_ledger_rows'
    ] loop
        execute format('create trigger immutable before update or delete on %s
for each row execute function private.reject_mutation()', table_name);
        execute format('create trigger immutable_truncate before truncate on %s
for each statement execute function private.reject_mutation()', table_name);
    end loop;
end;
$$;

-- Finance records are immutable; only the stable identity's selected observation changes.
create function private.guard_source_unit_identity() returns trigger
language plpgsql set search_path = '' as $$
begin
    if tg_op = 'DELETE' or
        (to_jsonb(new) - array['current_version_id', 'current_batch_id']) is distinct from
        (to_jsonb(old) - array['current_version_id', 'current_batch_id']) then
        raise exception 'source unit identity is immutable' using errcode = '23514';
    end if;
    return new;
end;
$$;
create trigger immutable_identity before update or delete on private.source_units
for each row execute function private.guard_source_unit_identity();

-- TRUNCATE fires no row trigger, so it is rejected separately.
create trigger immutable_truncate before truncate on private.source_units
for each statement execute function private.reject_mutation();

-- Reject late inserts into complete child sets, including inserts by trusted publishers.
create trigger freeze_child_rows after insert
on private.source_batch_units referencing new table as inserted_children
for each statement execute function private.freeze_child_rows(
    'private.source_preprocess_batches', 'unit_count', 'batch_id'
);
create constraint trigger complete_unit_count after insert
on private.source_preprocess_batches deferrable initially deferred
for each row execute function private.check_child_count(
    'private.source_batch_units', 'unit_count', 'batch_id'
);

create function private.check_source_batch() returns trigger language plpgsql set search_path
= '' as $$
declare acquisition private.source_acquisitions;
begin
    select * into strict acquisition from private.source_acquisitions where id = new.acquisition_id;
    if exists(select 1 from private.source_batch_units m join private.source_units u
        on u.id = m.unit_id
        where m.batch_id = new.id and (u.source, u.seller_namespace, u.amazon_scope)
            <> (acquisition.source, acquisition.seller_namespace, acquisition.amazon_scope)) then
        raise exception 'Batch unit belongs to a different Amazon source or account'
            using errcode = '23503';
    end if;
    if acquisition.source not in ('SHIPMENT', 'CAMPAIGN', 'PROMOTION') and new.row_count <> (
        select coalesce(sum(v.row_count), 0) from private.source_batch_units m
        join private.source_unit_versions v on v.id = m.version_id where m.batch_id = new.id) then
        raise exception 'Batch row count differs from its units' using errcode = '23514';
    end if;
    return null;
end;
$$;
create constraint trigger complete_source_batch after insert on private.source_preprocess_batches
deferrable initially deferred for each row execute function private.check_source_batch();

create function private.check_unit_content() returns trigger language plpgsql set search_path
= '' as $$
declare actual_count bigint;
begin
    execute format('select count(*) from %s where version_id = $1',
        private.unit_row_table(new.source)) into actual_count using new.id;
    if new.row_count <> actual_count or
        (new.source = 'FINANCES' and not exists(select 1 from private.finances_transactions
            where version_id = new.id and amount_count = new.row_count)) then
        raise exception 'Incomplete source unit rows' using errcode = '23514';
    end if;
    return null;
end;
$$;
create constraint trigger complete_unit_content after insert on private.source_unit_versions
deferrable initially deferred for each row execute function private.check_unit_content();
do $$
declare child text;
begin
    foreach child in array array['finances_amounts', 'ad_invoice_lines', 'storage_rows',
        'aged_storage_rows', 'removal_order_rows', 'inventory_ledger_rows'] loop
        execute format('create trigger freeze_unit_rows after insert
            on private.%I referencing new table as inserted_children
            for each statement execute function private.freeze_child_rows(%L,%L,%L)', child,
            'private.source_unit_versions', 'row_count', 'version_id');
    end loop;
end;
$$;

-- Objects are uploaded with immutable keys; client roles have no bucket policies.
insert into storage.buckets (id, name, public) values (
    'source-archives', 'source-archives', false
) on conflict (id) do update set public = false;

-- Source tables are administrator-only. Members never read them: their transactions,
-- totals and payout records come from definer functions that scope rows to their company.
-- A table that only definer functions read (acquisitions, reference records) has no policy.
do $$
declare source_table text;
begin
    foreach source_table in array array[
        'source_units', 'source_unit_versions', 'source_preprocess_batches', 'source_batch_units',
        'finances_transactions', 'finances_amounts', 'ad_invoices', 'ad_invoice_lines',
        'storage_rows', 'aged_storage_rows', 'removal_order_rows', 'inventory_ledger_rows',
        'reference_products'
    ] loop
        execute format(
            'create policy administrator_read on private.%I for select to authenticated '
            'using ((select private.is_administrator()))', source_table
        );
    end loop;
end;
$$;

-- Every Finances amount with its transaction and unit, under the tables' column names;
-- Amazon's transaction ID is the unit key. Unrounded amounts of every version, including
-- transactions that are not activity.
create view private.finances_amount_details with (security_invoker = true) as
select
    a.id,
    a.version_id,
    v.unit_id,
    u.seller_namespace,
    u.amazon_scope,
    u.unit_key as transaction_id,
    u.current_batch_id,
    t.posted_date,
    t.posted_at,
    t.marketplace_id,
    t.marketplace_name::text,
    t.customer_order_id,
    t.account_type,
    t.transaction_type,
    t.transaction_status,
    t.deferred_transaction_id,
    t.release_transaction_id,
    t.is_activity,
    t.currency,
    a.amount_number,
    a.amount_type,
    a.selbox_group::text,
    a.route::text,
    a.amount_part::text,
    a.asin,
    a.fnsku,
    a.reference_id,
    a.covered_month,
    a.ledger_first_month,
    a.ledger_last_month,
    a.sku,
    a.amount,
    a.quantity,
    a.fee_base,
    a.breakdown_path,
    a.item_index,
    a.breakdown_indexes,
    v.created_at,
    t.version_id = u.current_version_id as is_current
from private.finances_amounts as a
inner join private.finances_transactions as t on a.version_id = t.version_id
inner join private.source_unit_versions as v on t.version_id = v.id
inner join private.source_units as u on v.unit_id = u.id;

-- Every current charge that names an Amazon ID: Finances charges for promotions,
-- shipments and ad invoices, and the campaign lines of current ad invoices. The source is
-- the Amazon source that answers for the ID. Marketplace is not part of the identity, so
-- one ID can have charges in several.
create view private.reference_charges with (security_invoker = true) as
select
    f.route as source, -- noqa: RF04
    f.seller_namespace,
    f.amazon_scope,
    f.marketplace_name,
    f.reference_id as native_id,
    b.created_at as last_referenced_at,
    null::text as profile_id,
    null::text as campaign_aid,
    null::text as ad_program
from private.finances_amount_details as f
inner join private.source_preprocess_batches as b on f.current_batch_id = b.id
where
    f.is_current and f.is_activity and f.reference_id is not null
    and f.route in ('PROMOTION', 'AD_INVOICE', 'SHIPMENT')
union all
select
    'CAMPAIGN' as source, -- noqa: RF04
    u.seller_namespace,
    u.amazon_scope,
    i.marketplace_name,
    l.campaign_id,
    b.created_at,
    i.profile_id,
    l.campaign_aid,
    l.ad_program
from private.source_units as u
inner join private.ad_invoices as i on u.current_version_id = i.version_id
inner join private.ad_invoice_lines as l on i.version_id = l.version_id
inner join private.source_preprocess_batches as b on u.current_batch_id = b.id
where l.ad_program is not null;

-- Request each named ID once, in the context of its latest charge.
create view private.reference_id_requests with (security_invoker = true) as
with latest as (
    select distinct on (source, seller_namespace, amazon_scope, native_id)
        source, -- noqa: RF04
        seller_namespace,
        amazon_scope,
        marketplace_name,
        native_id,
        last_referenced_at,
        profile_id,
        campaign_aid,
        ad_program
    from private.reference_charges
    order by
        source asc,
        seller_namespace asc,
        amazon_scope asc,
        native_id asc,
        last_referenced_at desc,
        marketplace_name asc
)

select
    q.*,
    case
        when q.source = 'AD_INVOICE' then not exists (
            select 1
            from private.source_units as u
            inner join private.ad_invoices as i on u.current_version_id = i.version_id
            where
                u.seller_namespace = q.seller_namespace
                and u.amazon_scope = q.amazon_scope
                and u.unit_key = q.native_id
        ) else
            not exists (
                select 1 from private.reference_records as r
                where
                    (r.kind, r.seller_namespace, r.amazon_scope, r.native_id)
                    = (q.source, q.seller_namespace, q.amazon_scope, q.native_id)
            )
    end as missing
from latest as q;

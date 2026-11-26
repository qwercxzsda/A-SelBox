-- Inventory: the daily replenishment captures, their policy and the latest-capture views.

-- Daily replenishment observations are separate from financial source versions.
create table private.inventory_acquisitions (
    id public.local_uuid primary key default private.uuid7(),
    seller_namespace private.nonblank not null,
    amazon_scope private.nonblank not null,
    marketplace_id private.nonblank not null,
    marketplace_name public.marketplace_name not null,
    capture_date date not null check (isfinite(capture_date)),
    report_type text not null check (report_type = 'GET_FBA_INVENTORY_PLANNING_DATA'),
    report_id private.nonblank not null,
    report_document_id private.nonblank not null,
    report_created_at timestamptz not null check (isfinite(report_created_at)),
    downloaded_at timestamptz not null check (isfinite(downloaded_at)),
    document_sha256 private.sha256 not null,
    document jsonb not null check (jsonb_typeof(document) = 'object'), -- noqa: RF04
    api_metadata jsonb not null check (jsonb_typeof(api_metadata) = 'object'),
    created_at timestamptz not null default clock_timestamp(),
    unique (seller_namespace, amazon_scope, report_id),
    unique (seller_namespace, marketplace_name, capture_date, id)
);

create table private.inventory_daily_captures (
    id public.local_uuid primary key default private.uuid7(),
    seller_namespace private.nonblank not null,
    marketplace_name public.marketplace_name not null,
    capture_date date not null check (isfinite(capture_date)),
    acquisition_id public.local_uuid not null,
    preprocess_version private.nonblank not null,
    row_count integer not null check (row_count >= 0),
    diagnostics jsonb not null default '[]'::jsonb check (jsonb_typeof(diagnostics) = 'array'),
    created_at timestamptz not null default clock_timestamp(),
    unique (seller_namespace, marketplace_name, capture_date),
    foreign key (seller_namespace, marketplace_name, capture_date, acquisition_id)
    references private.inventory_acquisitions (seller_namespace, marketplace_name, capture_date, id)
);
create index inventory_captures_acquisition_idx
on private.inventory_daily_captures (acquisition_id);

create table private.inventory_items (
    capture_id public.local_uuid not null references private.inventory_daily_captures (id)
    on delete cascade,
    sku private.nonblank not null,
    source_line_number integer not null check (source_line_number > 0),
    snapshot_date date check (isfinite(snapshot_date)),
    available_quantity bigint check (available_quantity >= 0),
    fba_supply_quantity bigint check (fba_supply_quantity >= 0),
    inbound_quantity bigint check (inbound_quantity >= 0),
    inbound_working_quantity bigint check (inbound_working_quantity >= 0),
    inbound_shipped_quantity bigint check (inbound_shipped_quantity >= 0),
    inbound_received_quantity bigint check (inbound_received_quantity >= 0),
    reserved_quantity bigint check (reserved_quantity >= 0),
    reserved_transfer_quantity bigint check (reserved_transfer_quantity >= 0),
    reserved_processing_quantity bigint check (reserved_processing_quantity >= 0),
    reserved_customer_order_quantity bigint check (reserved_customer_order_quantity >= 0),
    unfulfillable_quantity bigint check (unfulfillable_quantity >= 0),
    sales_amount_90d private.exact_numeric,
    units_shipped_90d bigint check (units_shipped_90d >= 0),
    currency private.currency_code,
    health_status text check (health_status in (
        'Excess', 'Healthy', 'Low stock', 'Out of stock'
    )),
    minimum_inventory_units bigint check (minimum_inventory_units >= 0),
    days_of_supply private.exact_numeric,
    total_days_of_supply private.exact_numeric,
    recommended_ship_in_units bigint check (recommended_ship_in_units >= 0),
    recommended_ship_in_date date check (isfinite(recommended_ship_in_date)),
    recommended_action text check (recommended_action in (
        'Advertise listing', 'Create Outlet deal', 'CreateShippingPlan', 'Edit listing',
        'GoToRestock', 'GoToStranded', 'Lower price', 'NoExcessInventory',
        'NoRestockExcessActionRequired', 'SendToFBA'
    )),
    primary key (capture_id, sku),
    unique (capture_id, source_line_number),
    check (sales_amount_90d is null or currency is not null)
);

-- An acquisition is evidence: even trusted SQL cannot rewrite it.
create trigger immutable before update or delete on private.inventory_acquisitions
for each row execute function private.reject_mutation();
create trigger immutable_truncate before truncate on private.inventory_acquisitions
for each statement execute function private.reject_mutation();

-- Select whole source scopes before ownership filtering. A newer empty capture
-- must hide old SKU rows even when its own item set has nothing visible.
create function private.latest_inventory_capture_references() returns table (
    capture_id uuid, seller_namespace text, marketplace_name text, capture_date date,
    report_created_at timestamptz, preprocessed_at timestamptz
)
language sql stable security definer set search_path = '' as $$
    select latest.id::uuid,
        case when (select private.is_administrator()) then latest.seller_namespace::text end,
        latest.marketplace_name, latest.capture_date, a.report_created_at, latest.created_at
    from (
        select distinct on (c.seller_namespace, c.marketplace_name)
            c.id, c.seller_namespace, c.marketplace_name, c.capture_date, c.acquisition_id,
                c.created_at
        from private.inventory_daily_captures as c
        where (select private.is_administrator())
            or (select private.caller_company_id()) is not null
        order by c.seller_namespace, c.marketplace_name, c.capture_date desc
    ) as latest
    join private.inventory_acquisitions as a on a.id = latest.acquisition_id;
$$;

-- Acquisitions and captures have no policy: they are read only through the definer
-- function above.
create policy inventory_items_read on private.inventory_items
for select to authenticated using (
    (select private.is_administrator()) or (
        sku in (
            select o.native_id from private.current_owned_assignments() as o
            where o.kind = 'SKU'
        )
        and capture_id in (
            select c.capture_id from private.latest_inventory_capture_references() as c
        )
    )
);

create view public.latest_inventory_captures with (security_invoker = true) as
select
    capture_id,
    seller_namespace,
    marketplace_name,
    capture_date,
    report_created_at,
    preprocessed_at
from private.latest_inventory_capture_references();

create view public.latest_inventory_items with (security_invoker = true) as
select
    c.capture_id,
    c.seller_namespace,
    c.capture_date,
    c.marketplace_name,
    i.sku,
    o.company_id,
    c.report_created_at,
    c.preprocessed_at,
    i.snapshot_date,
    i.available_quantity,
    i.fba_supply_quantity,
    i.inbound_quantity,
    i.inbound_working_quantity,
    i.inbound_shipped_quantity,
    i.inbound_received_quantity,
    i.reserved_quantity,
    i.reserved_transfer_quantity,
    i.reserved_processing_quantity,
    i.reserved_customer_order_quantity,
    i.unfulfillable_quantity,
    i.sales_amount_90d,
    i.units_shipped_90d,
    i.currency,
    i.health_status,
    i.minimum_inventory_units,
    i.days_of_supply,
    i.total_days_of_supply,
    i.recommended_ship_in_units,
    i.recommended_ship_in_date,
    i.recommended_action
from public.latest_inventory_captures as c
inner join private.inventory_items as i on c.capture_id = i.capture_id
left join public.company_skus as o on i.sku = o.sku;

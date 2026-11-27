-- Assignments: the company of a SKU, campaign, promotion or shipment, and SelBox's fee rates
-- of a SKU; their guards and policies, the member's ownership projection, the candidates
-- from Amazon's records, the one writer, and the reference and SKU configuration API.

create table public.assignment_keys (
    id public.local_uuid primary key default private.uuid7(),
    kind public.assignment_kind not null,
    seller_namespace private.nonblank,
    amazon_scope private.nonblank,
    -- the SKU text, or Amazon's ID
    native_id private.nonblank not null,
    -- A key is written together with its first version and always has a current one.
    current_version_id public.local_uuid not null,
    created_at timestamptz not null default now(),
    unique nulls not distinct (kind, seller_namespace, amazon_scope, native_id),
    unique (id, kind),
    check ((kind = 'SKU') = (seller_namespace is null)),
    check ((seller_namespace is null) = (amazon_scope is null))
);

-- Every change, with a memo. Blank = no key, or a current version without a company. A blank
-- produces an unassigned difference.
create table public.assignment_versions (
    id public.local_uuid primary key default private.uuid7(),
    key_id public.local_uuid not null,
    kind public.assignment_kind not null,
    version_number bigint not null check (version_number > 0),
    -- empty: an administrator cleared it
    company_id public.local_uuid references public.companies (id),
    origin text not null check (origin in ('ADMINISTRATOR', 'AUTOMATIC')),
    -- the administrator; empty when automatic
    set_by uuid references auth.users (id),
    -- an automatic version says so here
    memo private.nonblank not null,
    fee_period_count integer not null check (fee_period_count >= 0),
    created_at timestamptz not null default now(),
    foreign key (key_id, kind) references public.assignment_keys (id, kind),
    unique (key_id, version_number),
    unique (key_id, id),
    -- The cron job writes only the first version of a key, and it always names a company. So it
    -- never changes an assignment that an administrator set or cleared.
    check (
        origin <> 'AUTOMATIC' or (version_number = 1 and company_id is not null and set_by is null)
    ),
    check (kind <> 'SKU' or origin = 'ADMINISTRATOR'),               -- a SKU has no default
    check (kind = 'SKU' or fee_period_count = 0)                     -- fee rates exist only on SKUs
);
create index assignment_versions_company_idx on public.assignment_versions (company_id);
create index assignment_versions_set_by_idx on public.assignment_versions (set_by);
-- The current version belongs to its key. The check waits for the end of the transaction,
-- because a new key and its first version name each other.
alter table public.assignment_keys add constraint assignment_keys_current_version
foreign key (id, current_version_id) references public.assignment_versions (key_id, id)
deferrable initially deferred;

-- SelBox's fee rate of a SKU, per marketplace and period. Only a SKU version has periods:
-- every other kind states a fee_period_count of zero, and a period beyond that count fails.
create table public.sku_fee_periods (
    id public.local_uuid primary key default private.uuid7(),
    assignment_version_id public.local_uuid not null references public.assignment_versions (id),
    marketplace_name public.marketplace_name not null,
    -- A finite first day, and an end that is finite or open. lower_inc is false for an
    -- empty range and for one without a start.
    valid_period daterange not null check (
        lower_inc(valid_period) and isfinite(lower(valid_period))
        and (upper_inf(valid_period) or isfinite(upper(valid_period)))
    ),
    fee_rate_percent private.exact_numeric not null check (
        fee_rate_percent between 0 and 100 and scale(fee_rate_percent) <= 6
    ),
    exclude using gist (assignment_version_id with =, marketplace_name with =, valid_period with &&)
);
-- The periods of a version in one marketplace. Every fee-bearing amount looks them up; a
-- B-tree probe costs a quarter of a probe of the exclusion constraint's GiST index.
create index sku_fee_periods_version_idx
on public.sku_fee_periods (assignment_version_id, marketplace_name);

-- Versions and fee periods are permanent: even trusted SQL cannot rewrite them.
do $$
declare table_name text;
begin
    foreach table_name in array array[
        'public.assignment_versions', 'public.sku_fee_periods'
    ] loop
        execute format('create trigger immutable before update or delete on %s
for each row execute function private.reject_mutation()', table_name);
        execute format('create trigger immutable_truncate before truncate on %s
for each statement execute function private.reject_mutation()', table_name);
    end loop;
end;
$$;

-- Only the current pointer of a key changes, and only forward: to a later version. That
-- the version belongs to the key is the foreign key's rule.
create function private.guard_current_assignment() returns trigger
language plpgsql set search_path = '' as $$
begin
    if tg_op = 'DELETE' or (to_jsonb(new) - 'current_version_id') is distinct from
        (to_jsonb(old) - 'current_version_id') then
        raise exception 'Assignment identity is immutable' using errcode = '23514';
    end if;
    if new.current_version_id <> old.current_version_id and (
        select v.version_number from public.assignment_versions v
        where v.id = new.current_version_id
    ) <= (
        select v.version_number from public.assignment_versions v
        where v.id = old.current_version_id
    ) then
        raise exception 'The current assignment version must advance' using errcode = '23514';
    end if;
    return new;
end;
$$;
create trigger immutable_identity
before update or delete on public.assignment_keys
for each row execute function private.guard_current_assignment();

-- TRUNCATE fires no row trigger, so it is rejected separately.
create trigger immutable_truncate before truncate on public.assignment_keys
for each statement execute function private.reject_mutation();

create trigger complete_period_insert
after insert on public.sku_fee_periods
referencing new table as inserted_children for each statement
execute function private.freeze_child_rows(
    'public.assignment_versions', 'fee_period_count', 'assignment_version_id'
);
create constraint trigger complete_period_set
after insert on public.assignment_versions
deferrable initially deferred
for each row execute function private.check_child_count(
    'public.sku_fee_periods', 'fee_period_count', 'assignment_version_id'
);

-- The member's boundary: the current assignments of the caller's company, of every kind.
-- No caller-selected user or company is accepted. Earlier versions and other companies'
-- keys stay administrator-only in the policies. Reading the underlying tables here avoids
-- their mutually dependent RLS paths. A SKU is owned by its exact text in every seller
-- account, so SKU keys carry no account.
create function private.current_owned_assignments() returns table (
    key_id uuid, kind text, native_id text, version_id uuid
)
language sql stable security definer set search_path = '' as $$
    select k.id, k.kind, k.native_id, v.id
    from public.assignment_versions as v
    join public.assignment_keys as k on k.id = v.key_id and k.current_version_id = v.id
    where v.company_id = (select private.caller_company_id());
$$;

-- Members read their company's current assignments of every kind; fee periods,
-- source facts and inventory stay on the SKU-only projection below.
create policy assignment_keys_read on public.assignment_keys for select to authenticated using (
    (select private.is_administrator()) or id in (
        select o.key_id from private.current_owned_assignments() as o
    )
);
create policy assignment_versions_read on public.assignment_versions
for select to authenticated using (
    (select private.is_administrator()) or id in (
        select o.version_id from private.current_owned_assignments() as o
    )
);
create policy periods_read on public.sku_fee_periods for select to authenticated using (
    (select private.is_administrator()) or assignment_version_id in (
        select o.version_id from private.current_owned_assignments() as o
    )
);

-- The current assignment of every SKU, including one an administrator cleared: its
-- missing company is part of the ownership diagnostics. The invoker keeps both tables'
-- row-level security.
create view private.current_sku_assignments with (security_invoker = true) as
select
    k.id as key_id,
    k.native_id as sku,
    v.id as assignment_version_id,
    v.company_id
from public.assignment_keys as k
inner join public.assignment_versions as v
    on k.kind = 'SKU' and k.id = v.key_id and k.current_version_id = v.id;

-- The SKUs that have a company.
create view public.company_skus with (security_invoker = true) as
select
    key_id,
    sku,
    company_id,
    assignment_version_id
from private.current_sku_assignments
where company_id is not null;

create view private.current_reference_assignments with (security_invoker = true) as
select
    k.kind,
    k.seller_namespace,
    k.amazon_scope,
    k.native_id,
    k.id as key_id,
    v.id,
    v.company_id,
    v.origin,
    v.memo,
    v.set_by,
    v.version_number
from public.assignment_keys as k
inner join public.assignment_versions as v on k.current_version_id = v.id
where k.kind <> 'SKU';

-- The marketplace of an assignable ID. A campaign or promotion has Amazon's own record,
-- which names one. A shipment record names none, so it takes the marketplaces of the
-- current Finances charges that name it.
create view private.reference_marketplaces with (security_invoker = true) as
select
    kind::text as kind,
    seller_namespace,
    amazon_scope,
    native_id,
    array[marketplace_name::text] as marketplace_names
from private.reference_records
where marketplace_name is not null
union all
select
    source as kind,
    seller_namespace,
    amazon_scope,
    native_id,
    array_agg(distinct marketplace_name collate "C" order by marketplace_name collate "C")
        as marketplace_names
from private.reference_charges
where source = 'SHIPMENT'
group by source, seller_namespace, amazon_scope, native_id;

-- Scope every Amazon identifier by regional account. SKU ownership is global.
create view private.assignment_candidates with (security_invoker = true) as
with keys as (
    select
        source as kind,
        seller_namespace,
        amazon_scope,
        native_id
    from private.reference_charges
    where source in ('PROMOTION', 'CAMPAIGN', 'SHIPMENT')
    union
    select
        kind,
        seller_namespace,
        amazon_scope,
        native_id
    from private.reference_records
    union
    select
        kind,
        seller_namespace,
        amazon_scope,
        native_id
    from private.current_reference_assignments
),

ledger_products as (
    select distinct
        u.seller_namespace,
        u.amazon_scope,
        r.asin,
        r.sku
    from private.inventory_ledger_rows as r
    inner join private.source_units as u on r.version_id = u.current_version_id
),

listed as (
    select
        r.kind,
        r.seller_namespace,
        r.amazon_scope,
        r.native_id,
        p.sku,
        p.asin
    from private.reference_records as r
    inner join private.reference_products as p on r.id = p.record_id
),

products as (
    select distinct
        k.*,
        i.asin,
        coalesce(i.sku, l.sku) as sku
    from keys as k left join listed as i
        on
            (i.kind, i.seller_namespace, i.amazon_scope, i.native_id)
            = (k.kind, k.seller_namespace, k.amazon_scope, k.native_id)
    left join ledger_products as l on
        i.sku is null and i.asin = l.asin
        and (l.seller_namespace, l.amazon_scope) = (k.seller_namespace, k.amazon_scope)
),

candidates as (
    select
        p.kind,
        p.seller_namespace,
        p.amazon_scope,
        p.native_id,
        coalesce(array_agg(distinct p.sku order by p.sku) filter (where p.sku is not null), '{}')
            as skus,
        coalesce(jsonb_agg(
            jsonb_build_object('sku', p.sku, 'asin', p.asin, 'company_id', s.company_id)
            order by p.sku, p.asin
        ) filter (where p.sku is not null or p.asin is not null
        ), '[]') as products,
        case
            when count(*) = count(s.company_id) and count(distinct s.company_id) = 1
                then min(s.company_id::text)::uuid
        end as suggested_company_id
    from products as p left join private.current_sku_assignments as s on p.sku = s.sku
    group by p.kind, p.seller_namespace, p.amazon_scope, p.native_id
)

select
    c.*,
    a.company_id,
    a.origin,
    a.key_id,
    a.id as current_version_id,
    case
        when a.company_id is null then 'NO_ASSIGNMENT'
        when exists (
            select 1
            from private.current_sku_assignments as s
            where
                s.sku = any(c.skus)
                and s.company_id <> a.company_id
        ) then 'PRODUCTS_DISAGREE'
    end as warning
from candidates as c
left join
    private.current_reference_assignments as a
    on
        c.kind = a.kind and c.seller_namespace = a.seller_namespace
        and c.amazon_scope = a.amazon_scope and c.native_id = a.native_id;

-- The one writer of assignment versions, for every kind. It creates the key with its first
-- version, or locks the existing key and compares its current version with the one the
-- caller started from, then writes the next version with its complete set of fee periods.
-- A stale edit raises PT409. A SKU key has no seller account. Callers request the payout
-- refresh, once for everything they wrote.
create function private.write_assignment_version(
    p_kind text, p_seller_namespace text, p_amazon_scope text, p_native_id text,
    p_company_id uuid, p_expected_version_id uuid, p_memo text,
    p_origin text default 'ADMINISTRATOR', p_fee_periods jsonb default '[]'
)
returns uuid language plpgsql set search_path = '' as $$
declare
    written_id uuid := private.uuid7();
    key public.assignment_keys;
    previous public.assignment_versions;
begin
    perform private.lock_payout_inputs_shared();
    insert into public.assignment_keys as k (
        kind, seller_namespace, amazon_scope, native_id, current_version_id
    ) values (p_kind, p_seller_namespace, p_amazon_scope, p_native_id, written_id)
    on conflict (kind, seller_namespace, amazon_scope, native_id) do nothing
    returning k.* into key;
    if key.id is null then
        -- The key exists. Its row lock serializes writers; the current version is read
        -- only after the lock is held.
        select * into strict key from public.assignment_keys as k
        where k.kind = p_kind and k.native_id = p_native_id
            and k.seller_namespace is not distinct from p_seller_namespace
            and k.amazon_scope is not distinct from p_amazon_scope
        for update;
        select * into strict previous from public.assignment_versions as v
        where v.id = key.current_version_id;
    end if;
    if previous.id is distinct from p_expected_version_id then
        raise exception 'Assignment changed while editing' using errcode = 'PT409';
    end if;
    insert into public.assignment_versions (
        id, key_id, kind, version_number, company_id, origin, set_by, memo, fee_period_count
    ) values (
        written_id, key.id, key.kind, coalesce(previous.version_number, 0) + 1, p_company_id,
        p_origin, case when p_origin = 'ADMINISTRATOR' then auth.uid() end, p_memo,
        jsonb_array_length(p_fee_periods)
    );
    insert into public.sku_fee_periods (
        assignment_version_id, marketplace_name, valid_period, fee_rate_percent
    )
    select written_id, period->>'marketplace_name',
        daterange((period->>'valid_from')::date, (period->>'valid_to')::date, '[)'),
        (period->>'fee_rate_percent')::numeric
    from jsonb_array_elements(p_fee_periods) as periods(period);
    if previous.id is not null then
        update public.assignment_keys set current_version_id = written_id where id = key.id;
    end if;
    return written_id;
end;
$$;

create function private.set_reference_assignment(
    p_seller_namespace text, p_amazon_scope text, p_kind text,
    p_native_id text, p_company_id uuid, p_expected_version_id uuid, p_memo text
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare written_id uuid;
begin
    perform private.require_administrator();
    if not exists (
        select 1 from private.assignment_candidates
        where (kind, seller_namespace, amazon_scope, native_id)
            = (p_kind, p_seller_namespace, p_amazon_scope, p_native_id)
    ) then
        raise exception 'Unknown assignment key' using errcode = '22023';
    end if;
    written_id := private.write_assignment_version(
        p_kind, p_seller_namespace, p_amazon_scope, p_native_id,
        p_company_id, p_expected_version_id, p_memo
    );
    perform private.request_all_payout_report_refreshes();
    return written_id;
end;
$$;

create function public.set_reference_assignment(
    p_seller_namespace text, p_amazon_scope text, p_kind text,
    p_native_id text, p_company_id uuid, p_expected_version_id uuid, p_memo text
)
returns uuid language sql security invoker set search_path = '' as $$
    select private.set_reference_assignment(
        p_seller_namespace, p_amazon_scope, p_kind, p_native_id,
        p_company_id, p_expected_version_id, p_memo
    );
$$;

-- The scheduled job: give every blank ID a first version when all of its products belong to
-- one company. It never changes an ID that already has a version. The exclusive inputs lock
-- keeps ownership unchanged between candidate selection and the writes, so a changed SKU
-- cannot supply a stale default. Read-only attribution stays lock free.
create function private.default_reference_assignments() returns integer
language plpgsql set search_path = '' as $$
declare
    candidate record;
    applied integer := 0;
begin
    perform private.lock_payout_inputs_exclusive();
    for candidate in
        select * from private.assignment_candidates
        where current_version_id is null and suggested_company_id is not null
        order by kind, seller_namespace, amazon_scope, native_id
    loop
        perform private.write_assignment_version(
            candidate.kind, candidate.seller_namespace, candidate.amazon_scope,
            candidate.native_id, candidate.suggested_company_id, null,
            'Automatically assigned from product ownership', 'AUTOMATIC'
        );
        applied := applied + 1;
    end loop;
    -- One refresh request for all the versions of the run.
    if applied > 0 then
        perform private.request_all_payout_report_refreshes();
    end if;
    return applied;
end;
$$;

-- Return the complete list in one scalar JSON value, unaffected by REST row limits.
-- Both roles receive Amazon's name when a reference record supplies one.
-- Administrators read every known ID with its origin, warning, suggestion and products.
-- Members read only their company's current assignments. The review fields come from
-- administrator-only sources and reveal other companies' SKU ownership, so member
-- items omit them and that branch never reads products or SKU assignments.
create function private.reference_assignments() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare administrator boolean := private.is_administrator();
begin
    perform private.require_account();
    return (
        with visible as (
            select c.kind, c.seller_namespace, c.amazon_scope, c.native_id, c.company_id,
                c.key_id, c.current_version_id, jsonb_build_object(
                    'origin', c.origin, 'warning', c.warning,
                    'suggested_company_id', c.suggested_company_id, 'products', c.products
                ) as review
            from private.assignment_candidates as c
            where administrator
            union all
            select a.kind, a.seller_namespace, a.amazon_scope, a.native_id, a.company_id,
                a.key_id, a.id, '{}'::jsonb
            from private.current_reference_assignments as a
            join private.current_owned_assignments() as o on o.version_id = a.id
            where not administrator
        )
        select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object(
            'kind', v.kind, 'seller_namespace', v.seller_namespace,
            'amazon_scope', v.amazon_scope, 'native_id', v.native_id,
            'name', nullif(r.attributes ->> case v.kind
                when 'CAMPAIGN' then 'name'
                when 'PROMOTION' then 'promotionTitle'
                when 'SHIPMENT' then 'ShipmentName'
            end, ''),
            'marketplace_names', coalesce(m.marketplace_names, '{}'::text[]),
            'company_id', v.company_id, 'key_id', v.key_id,
            'current_version_id', v.current_version_id
        ) || v.review order by v.native_id collate "C", v.kind, v.seller_namespace,
            v.amazon_scope), '[]'::jsonb))
        from visible as v
        left join private.reference_records as r
            using (kind, seller_namespace, amazon_scope, native_id)
        left join private.reference_marketplaces as m
            using (kind, seller_namespace, amazon_scope, native_id)
    );
end;
$$;

create function public.reference_assignments() returns jsonb
language sql stable security invoker set search_path = '' as $$
    select private.reference_assignments();
$$;

-- Every SKU the application knows: in a Finances activity amount, the current inventory
-- ledger, a reference record or an assignment. It reads as its caller, so the source
-- tables' policies apply.
-- Seek past every occurrence of the previous SKU. Its qualifying activity may
-- be on any retained version, even if that version is no longer current.
create function private.known_skus() returns setof text
language sql stable security invoker set search_path = '' as $$
    with recursive finance_skus(sku) as (
        (select a.sku from private.finances_amounts a
        join private.finances_transactions t using(version_id)
        where a.sku is not null and t.is_activity order by a.sku limit 1)
        union all
        select next_sku.sku from finance_skus previous
        cross join lateral (
            select a.sku from private.finances_amounts a
            join private.finances_transactions t using(version_id)
            where a.sku > previous.sku and t.is_activity order by a.sku limit 1
        ) next_sku
    ), sku_values as (
        select sku from finance_skus
        union all
        select r.sku from private.inventory_ledger_rows r
        join private.source_units u on u.current_version_id = r.version_id
        union all
        select sku from private.reference_products
        union all
        select native_id from public.assignment_keys where kind = 'SKU'
    )
    select distinct s.sku collate "C" as sku
    from sku_values as s where s.sku is not null;
$$;

-- Return the complete catalog in one scalar JSON value, unaffected by REST row limits.
-- Only an administrator can call this RPC. Members obtain their SKU choices from
-- company_skus instead.
create function public.sku_filter_options() returns jsonb
language plpgsql stable security invoker
set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
begin
    perform private.require_administrator();
    return (
        select jsonb_build_object(
            'values', coalesce(jsonb_agg(s.sku order by s.sku collate "C"), '[]'::jsonb)
        )
        from private.known_skus() as s(sku)
    );
end;
$$;

-- Configuration reads include unregistered imports and incomplete current settings.
-- Administrator batches validate changed SKUs; these reads still diagnose all
-- known SKUs so unrelated ownership and fee gaps remain visible for payouts.
-- Source publication remains independent: later imports may create new gaps.

-- Both read diagnostics and write validation share the same query of sources and assignments.
-- Missing dates are compressed after coverage checks, so separate valid periods
-- may cover an otherwise contiguous requirement without producing a false gap.
create function private.sku_configuration_items(p_skus text[]) returns jsonb
language sql stable security invoker set search_path = '' as $$
    with identities as materialized (
        select selected.sku, k.id as key_id, v.id as assignment_version_id, v.company_id
        from unnest(p_skus) as selected(sku)
        left join public.assignment_keys as k on k.kind = 'SKU' and k.native_id = selected.sku
        left join public.assignment_versions as v on v.id = k.current_version_id
    ), periods as materialized (
        select i.sku, p.marketplace_name, p.valid_period, p.fee_rate_percent
        from identities as i
        join public.sku_fee_periods as p on p.assignment_version_id = i.assignment_version_id
    ), required_dates as materialized (
        -- A current activity amount with a fee base needs a fee rate on its posting day.
        select distinct a.sku, t.marketplace_name::text, t.posted_date
        from private.finances_amounts as a
        join private.finances_transactions as t using(version_id)
        join private.source_units as u on u.current_version_id = a.version_id
        where a.sku = any(p_skus) and a.fee_base is not null and t.is_activity
    ), date_groups as (
        select sku, marketplace_name, posted_date,
            posted_date - row_number() over (
                partition by sku, marketplace_name order by posted_date
            )::integer as consecutive_group
        from required_dates
    ), requirements as (
        select sku, marketplace_name, min(posted_date) as valid_from,
            max(posted_date) + 1 as valid_to
        from date_groups group by sku, marketplace_name, consecutive_group
    ), missing_dates as (
        select d.sku, d.marketplace_name, d.posted_date
        from required_dates as d
        where not exists (
            select 1 from periods as p
            where p.sku = d.sku and p.marketplace_name = d.marketplace_name
                and p.valid_period @> d.posted_date
        )
    ), missing_groups as (
        select sku, marketplace_name, posted_date,
            posted_date - row_number() over (
                partition by sku, marketplace_name order by posted_date
            )::integer as consecutive_group
        from missing_dates
    ), issues as (
        select sku, 'missing_company'::text as kind, null::text as marketplace_name,
            null::date as valid_from, null::date as valid_to
        from identities where company_id is null
        union all
        select sku, 'missing_fee', marketplace_name, min(posted_date), max(posted_date) + 1
        from missing_groups group by sku, marketplace_name, consecutive_group
    ), period_items as (
        select sku, jsonb_agg(jsonb_build_object(
            'marketplace_name', marketplace_name,
            'valid_from', lower(valid_period), 'valid_to', upper(valid_period),
            'fee_rate_percent', fee_rate_percent::text
        ) order by marketplace_name collate "C", lower(valid_period)) as items
        from periods group by sku
    ), requirement_items as (
        select sku, jsonb_agg(jsonb_build_object(
            'marketplace_name', marketplace_name, 'valid_from', valid_from, 'valid_to', valid_to
        ) order by marketplace_name collate "C", valid_from) as items
        from requirements group by sku
    ), issue_items as (
        select sku, jsonb_agg(jsonb_build_object(
            'sku', sku, 'kind', kind, 'marketplace_name', marketplace_name,
            'valid_from', valid_from, 'valid_to', valid_to
        ) order by kind, marketplace_name collate "C", valid_from) as items
        from issues group by sku
    )
    select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object(
        'sku', i.sku, 'key_id', i.key_id, 'company_id', i.company_id,
        'assignment_version_id', i.assignment_version_id,
        'periods', coalesce(p.items, '[]'::jsonb),
        'requirements', coalesce(r.items, '[]'::jsonb), 'issues', coalesce(e.items, '[]'::jsonb)
    ) order by i.sku collate "C"), '[]'::jsonb))
    from identities i
    left join period_items p using (sku)
    left join requirement_items r using (sku)
    left join issue_items e using (sku);
$$;

-- An administrator reads every known SKU, a member the SKUs of the own company.
create function private.sku_configuration() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
    perform private.require_account();
    return private.sku_configuration_items(case when private.is_administrator()
        then array(select private.known_skus())
        else array(
            select o.native_id from private.current_owned_assignments() as o where o.kind = 'SKU'
        ) end);
end;
$$;

create function public.sku_configuration() returns jsonb
language sql stable security invoker set search_path = '' as $$
    select private.sku_configuration();
$$;

-- Page immutable assignments first. Their periods share the same statement snapshot
-- and the underlying tables' administrator/member policies. The extra version is
-- used only for has_next; its periods are never fetched.
create function public.sku_configuration_history(
    p_key_id uuid, p_limit integer default 10, p_offset bigint default 0
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
begin
    perform private.validate_page_bounds(p_limit, p_offset);
    return (
        with versions as materialized (
            select id, key_id, company_id, version_number, memo, fee_period_count, created_at
            from public.assignment_versions
            where kind = 'SKU' and key_id = p_key_id
            order by version_number desc limit p_limit + 1 offset p_offset
        ), page as (
            select * from versions order by version_number desc limit p_limit
        )
        select jsonb_build_object('rows', coalesce(jsonb_agg(
            to_jsonb(v) || jsonb_build_object(
                'created_at', v.created_at::text, 'version_number', v.version_number::text,
                'fee_period_count', v.fee_period_count::text,
                'periods', array(select jsonb_build_object(
                    'marketplace_name', p.marketplace_name, 'valid_from', lower(p.valid_period),
                    'valid_to', upper(p.valid_period), 'fee_rate_percent', p.fee_rate_percent::text
                ) from public.sku_fee_periods p where p.assignment_version_id = v.id
                    order by p.marketplace_name, p.valid_period, p.id)
            ) order by v.version_number desc
        ), '[]'::jsonb), 'has_next', (select count(*) > p_limit from versions))
        from page v
    );
end;
$$;
-- The REST boundary accepts one closed batch shape. Typed columns and table
-- constraints validate values; this guard only prevents omitted/extra fields and
-- JSON coercions from silently changing the requested operation.
create function private.sku_configuration_shape_valid(p_changes jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
    change_fields constant text[] := array['sku', 'company_id', 'expected_version_id', 'periods'];
    period_fields constant text[] := array['marketplace_name', 'valid_from', 'valid_to',
        'fee_rate_percent'];
    change jsonb; period jsonb;
begin
    if jsonb_typeof(p_changes) is distinct from 'array' then return false; end if;
    if jsonb_array_length(p_changes) = 0 then return false; end if;
    for change in select value from jsonb_array_elements(p_changes) loop
        if jsonb_typeof(change) is distinct from 'object' then return false; end if;
        if not (change ?& change_fields) or change - change_fields <> '{}'::jsonb
            or jsonb_typeof(change->'sku') <> 'string'
            or jsonb_typeof(change->'company_id') not in ('string', 'null')
            or jsonb_typeof(change->'expected_version_id') not in ('string', 'null')
            or jsonb_typeof(change->'periods') <> 'array' then return false;
        end if;
        for period in select value from jsonb_array_elements(change->'periods') loop
            if jsonb_typeof(period) is distinct from 'object' then return false; end if;
            if not (period ?& period_fields) or period - period_fields <> '{}'::jsonb
                or jsonb_typeof(period->'marketplace_name') <> 'string'
                or jsonb_typeof(period->'valid_from') <> 'string'
                or jsonb_typeof(period->'valid_to') not in ('string', 'null')
                or jsonb_typeof(period->'fee_rate_percent') <> 'string'
                or period->>'valid_from' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                or (period->>'valid_to' is not null
                    and period->>'valid_to' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then return false;
            end if;
        end loop;
    end loop;
    return not exists (select 1 from jsonb_array_elements(p_changes) as changes(value)
        group by value->>'sku' having count(*) > 1);
end;
$$;

-- Publish a batch of SKU assignments with their fee periods: all of them or none. Each
-- change names the version its editor started from; a stale one fails the batch.
-- Completeness is checked for every changed SKU against the one resulting configuration
-- after all writes. Unrelated gaps remain visible to global readiness diagnostics. Later
-- source publications may expose new gaps and do not invalidate this publication.
create function private.publish_sku_configuration(p_changes jsonb, p_memo text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare change jsonb; written uuid[] := '{}';
    published jsonb := '[]'::jsonb; configuration jsonb; issues jsonb;
begin
    perform private.require_administrator();
    perform private.lock_payout_inputs_shared();
    if not private.sku_configuration_shape_valid(p_changes) then
        raise exception 'Invalid SKU configuration' using errcode = '23514',
            detail = '{"code":"SKU_CONFIGURATION_INVALID"}';
    end if;
    -- Concurrent batches write in the same SKU order, so their key locks cannot deadlock.
    for change in select value from jsonb_array_elements(p_changes)
        order by value->>'sku' collate "C" loop
        begin
            written := written || private.write_assignment_version(
                'SKU', null, null, change->>'sku', (change->>'company_id')::uuid,
                (change->>'expected_version_id')::uuid, p_memo, 'ADMINISTRATOR',
                change->'periods'
            );
        exception
            when sqlstate 'PT409' then
                raise exception 'SKU configuration changed while editing' using errcode = 'PT409',
                    detail = '{"code":"SKU_CONFIGURATION_STALE"}';
            when data_exception or integrity_constraint_violation then
                raise exception 'Invalid SKU configuration' using errcode = '23514',
                    detail = '{"code":"SKU_CONFIGURATION_INVALID"}';
        end;
        published := published || jsonb_build_array(jsonb_build_object(
            'sku', change->>'sku', 'assignment_version_id', written[cardinality(written)]
        ));
    end loop;
    -- Recheck access after waiting for locks, independently of the selected SKU
    -- list. Validation must never fall back to a member-only configuration read.
    perform private.require_administrator();
    configuration := private.sku_configuration_items(array(
        select value->>'sku' from jsonb_array_elements(p_changes)
    ));
    select coalesce(jsonb_agg(issue order by issue->>'sku' collate "C", issue->>'kind',
        issue->>'marketplace_name' collate "C", issue->>'valid_from'), '[]'::jsonb)
    into issues
    from jsonb_array_elements(configuration->'items') as items(item)
    cross join lateral jsonb_array_elements(item->'issues') as item_issues(issue)
    where item->>'company_id' is not null;
    if jsonb_array_length(issues) > 0 then
        raise exception 'SKU configuration is incomplete' using errcode = '23514',
            detail = jsonb_build_object('code', 'SKU_CONFIGURATION_INCOMPLETE', 'issues',
                issues)::text;
    end if;
    perform private.request_payout_refresh_for_skus(array(
        select v.key_id from public.assignment_versions v where v.id = any(written)
    ));
    return jsonb_build_object('published', published, 'changed_count',
        jsonb_array_length(published));
end;
$$;

create function public.publish_sku_configuration(p_changes jsonb, p_memo text)
returns jsonb language sql volatile security invoker set search_path = '' as $$
    select private.publish_sku_configuration(p_changes, p_memo);
$$;

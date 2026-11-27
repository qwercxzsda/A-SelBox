-- Company payout reports: their tables and checks, Finances coverage, publication, the
-- refresh queue and worker, readiness, the records and totals of a report, and the schedule.
-- noqa: disable=AM04

-- One report per company, calendar month, marketplace and currency; a newer report for the
-- same scope supersedes the earlier one. A company month without amounts has one report
-- without marketplace and currency.
create table public.company_payout_reports (
    id public.local_uuid primary key default private.uuid7(),
    company_id public.local_uuid not null references public.companies (id),
    marketplace_name public.marketplace_name,
    currency private.currency_code,
    month private.month_start not null, -- noqa: RF04
    record_count integer not null check (record_count >= 0),
    source_version_count integer not null check (source_version_count >= 0),
    assignment_version_count integer not null check (assignment_version_count >= 0),
    source_amount private.exact_numeric not null,
    fee_amount private.exact_numeric not null,
    company_amount private.exact_numeric not null,
    created_at timestamptz not null default clock_timestamp(),
    check (company_amount = source_amount + fee_amount),
    check (currency is not null or (
        record_count = 0 and source_amount = 0 and fee_amount = 0 and company_amount = 0
    ))
);
create index company_payout_reports_scope_idx on public.company_payout_reports (
    company_id, month, marketplace_name, currency, created_at desc, id desc
);

create table private.payout_report_source_versions (
    report_id public.local_uuid not null references public.company_payout_reports (id),
    unit_id public.local_uuid not null,
    version_id public.local_uuid not null,
    primary key (report_id, unit_id) include (version_id),
    foreign key (unit_id, version_id) references private.source_unit_versions (unit_id, id)
);
create index payout_source_version_idx on private.payout_report_source_versions (version_id);

create table private.payout_report_assignment_versions (
    report_id public.local_uuid not null references public.company_payout_reports (id),
    key_id public.local_uuid not null,
    version_id public.local_uuid not null,
    primary key (report_id, key_id) include (version_id),
    foreign key (key_id, version_id) references public.assignment_versions (key_id, id)
);

-- The work queue of the payout worker: a company month is pending from a request until the
-- worker has published it. This is operational state; immutable reports remain the
-- financial evidence.
create table private.payout_report_refresh_state (
    company_id public.local_uuid not null references public.companies (id) on delete cascade,
    month private.month_start not null, -- noqa: RF04
    pending boolean not null default true,
    next_attempt_at timestamptz not null default clock_timestamp(),
    failure_count integer not null default 0 check (failure_count >= 0),
    last_attempt_at timestamptz,
    last_success_at timestamptz,
    last_error_sqlstate text check (last_error_sqlstate ~ '^[0-9A-Z]{5}$'),
    last_error_message text,
    last_failure_reason private.payout_failure_reason,
    primary key (company_id, month),
    check (num_nonnulls(last_error_sqlstate, last_error_message, last_failure_reason) in (0, 3))
);

-- The worker reads only pending rows, so an idle check does not depend on report history.
create index payout_report_refresh_pending_idx
on private.payout_report_refresh_state (next_attempt_at, month, company_id)
where pending;

-- Reports and their pins are evidence: even trusted SQL cannot rewrite them.
do $$
declare table_name text;
begin
    foreach table_name in array array[
        'public.company_payout_reports', 'private.payout_report_source_versions',
        'private.payout_report_assignment_versions'
    ] loop
        execute format('create trigger immutable before update or delete on %s
for each row execute function private.reject_mutation()', table_name);
        execute format('create trigger immutable_truncate before truncate on %s
for each statement execute function private.reject_mutation()', table_name);
    end loop;
end;
$$;

-- Reject late inserts into complete child sets, including inserts by trusted publishers.
create trigger freeze_child_rows after insert
on private.payout_report_source_versions referencing new table as inserted_children
for each statement execute function private.freeze_child_rows(
    'public.company_payout_reports', 'source_version_count', 'report_id'
);
create constraint trigger complete_source_version_count after insert
on public.company_payout_reports deferrable initially deferred
for each row execute function private.check_child_count(
    'private.payout_report_source_versions', 'source_version_count', 'report_id'
);
create trigger freeze_child_rows after insert
on private.payout_report_assignment_versions referencing new table as inserted_children
for each statement execute function private.freeze_child_rows(
    'public.company_payout_reports', 'assignment_version_count', 'report_id'
);
create constraint trigger complete_assignment_version_count after insert
on public.company_payout_reports deferrable initially deferred
for each row execute function private.check_child_count(
    'private.payout_report_assignment_versions', 'assignment_version_count', 'report_id'
);

-- Deferred validation runs after both sets of pins have been written.
create function private.check_company_payout_report() returns trigger
language plpgsql set search_path = '' as $$
begin
    if not exists(select 1 from private.payout_report_records(new.id) p
        having (count(*), coalesce(sum(p.source_amount), 0), coalesce(sum(p.fee_amount), 0),
            coalesce(sum(p.company_amount), 0))
            = (new.record_count, new.source_amount, new.fee_amount, new.company_amount)) then
        raise exception 'Payout totals differ from their pinned versions' using errcode = '23514';
    end if;
    return null;
end;
$$;
create constraint trigger complete_company_payout_report
after insert on public.company_payout_reports
deferrable initially deferred for each row execute function private.check_company_payout_report();

-- Members read their own frozen payouts even if current SKU ownership changes.
-- Supporting rows, complete manifests and exclusion evidence stay administrator-only.
create policy payout_reports_read on public.company_payout_reports for select to authenticated
using (
    (select private.is_administrator()) or company_id = (select private.caller_company_id())
);
-- One latest report per company/month/marketplace and currency. Source namespaces
-- are provenance only. Invoker security keeps the underlying company RLS.
create view public.latest_company_payout_reports with (security_invoker = true) as
select distinct on (
    r.company_id, r.month, r.marketplace_name, r.currency
)
    r.*,
    lead(r.id) over (
        partition by r.company_id, r.month, r.marketplace_name, r.currency
        order by r.created_at desc, r.id desc
    ) is not null as has_earlier_version
from public.company_payout_reports as r
where
    r.currency is not null or not exists (
        select 1 from public.company_payout_reports as other
        where
            other.company_id = r.company_id and other.month = r.month
            and other.currency is not null
    )
order by
    r.company_id asc, r.month asc, r.marketplace_name asc,
    r.currency asc, r.created_at desc, r.id desc;

-- A month is paid out once it has been over for two calendar months: its last day is
-- before this date. UTC makes the boundary independent of session time zones.
create function private.mature_cutoff_date()
returns date
language sql stable parallel safe security invoker set search_path = '' as $$
    select ((current_timestamp at time zone 'UTC')::date - interval '2 months')::date;
$$;

-- The newest month that is paid out. Every other rule about mature months uses this one;
-- it never selects a transaction's authoritative source.
create function private.latest_mature_month()
returns date
language sql stable parallel safe security invoker set search_path = '' as $$
    select (date_trunc('month', private.mature_cutoff_date()) - interval '1 month')::date;
$$;

-- A payout needs every marketplace-local day of its month covered by a successful,
-- still-current Finances run. Missing inputs raise; they never disappear through filtering.
-- Compare each candidate batch's interval once, before expanding the small day
-- calendar. This avoids rescanning a whole regional batch for every marketplace and day.
create function private.reconciled_finances_days(p_start date, p_end date, p_marketplace text)
returns table (seller_namespace text, marketplace_name text, day date)
language sql stable security invoker set search_path = '' as $$
    with candidates as materialized (
        select b.id as batch_id, a.seller_namespace::text, a.amazon_scope,
            a.marketplace_ids, a.api_metadata,
            greatest(p_start, a.reconciliation_start_date) as start_date,
            least(p_end, a.reconciliation_end_date) as end_date
        from private.source_acquisitions a
        join private.source_preprocess_batches b on b.acquisition_id = a.id
        where a.reconciliation_start_date <= p_end and a.reconciliation_end_date >= p_start
            and (p_marketplace is null or exists (
                select 1
                from jsonb_array_elements(a.api_metadata->'coverage_marketplaces') marketplace
                where marketplace->>'marketplace_name' = p_marketplace
            ))
    ), mismatches as materialized (
        -- A reconciled member was superseded, including movement out of its old day.
        select c.batch_id, v.marketplace_name, v.posted_date
        from candidates c
        join private.source_batch_units m on m.batch_id = c.batch_id
        join private.finances_transactions v on v.version_id = m.version_id
        join private.source_units t on t.id = m.unit_id
        where v.posted_date between p_start and p_end
            and v.posted_date between c.start_date and c.end_date
            and (p_marketplace is null or v.marketplace_name = p_marketplace)
            and t.current_version_id is distinct from m.version_id
        union
        -- A current transaction/version was not part of that reconciled observation.
        select c.batch_id, v.marketplace_name, v.posted_date
        from candidates c
        join private.source_units t
            on t.seller_namespace = c.seller_namespace and t.amazon_scope = c.amazon_scope
        join private.finances_transactions v on v.version_id = t.current_version_id
            and v.marketplace_id = any(c.marketplace_ids)
            and v.posted_date between c.start_date and c.end_date
        left join private.source_batch_units m
            on m.batch_id = c.batch_id and m.unit_id = t.id and m.version_id = t.current_version_id
        where v.posted_date between p_start and p_end
            and (p_marketplace is null or v.marketplace_name = p_marketplace)
            and m.unit_id is null
    )
    -- A day is reconciled when any covering batch has no mismatch on it.
    select distinct c.seller_namespace, marketplace->>'marketplace_name', day.value::date
    from candidates c
    cross join lateral jsonb_array_elements(c.api_metadata->'coverage_marketplaces') marketplace
    cross join lateral generate_series(c.start_date::timestamp, c.end_date::timestamp,
        interval '1 day') day(value)
    where (p_marketplace is null or marketplace->>'marketplace_name' = p_marketplace)
        and not exists (
            select 1 from mismatches m where m.batch_id = c.batch_id
                and m.marketplace_name = marketplace->>'marketplace_name'
                and m.posted_date = day.value::date
        );
$$;

create function private.payout_company_eligible(p_company_id uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
    select exists(select 1 from private.current_sku_assignments where company_id = p_company_id)
        or exists(select 1 from private.current_reference_assignments
            where company_id = p_company_id);
$$;

create function private.payout_month_eligible(p_company_id uuid, p_month date) returns boolean
language sql stable security invoker set search_path = '' as $$
    select private.payout_company_eligible(p_company_id) or exists(
        select 1 from public.company_payout_reports where company_id = p_company_id
            and month = p_month);
$$;

-- A payout month is a mature calendar month, named by its first day.
create function private.require_mature_month(p_month date) returns void
language plpgsql stable security invoker set search_path = '' as $$
begin
    perform private.require_value(p_month::text, 'private.month_start',
        'Choose the first day of a calendar month');
    if p_month > private.latest_mature_month() then
        raise exception 'The selected month is not yet eligible' using errcode = '22023';
    end if;
end;
$$;

-- Whether every day of a month is reconciled, per marketplace (one marketplace, or all when
-- p_marketplace is null). Accounts are a declared source scope. An absent day is unknown even
-- if every reference is already assigned; a successful empty Finances day is evidence. A
-- marketplace without a row has no evidence at all.
create function private.payout_finances_coverage(p_month date, p_marketplace text)
returns table (marketplace_name text, complete boolean) language sql stable as $$
    with month as (
        select (p_month + interval '1 month - 1 day')::date as last_day
    ), marketplaces as (
        select distinct a.seller_namespace::text,
            m.value->>'marketplace_name' as marketplace_name
        from private.source_acquisitions a
        cross join lateral jsonb_array_elements(a.api_metadata->'coverage_marketplaces') m
        where a.reconciliation_start_date <= (select last_day from month)
        union
        select distinct f.seller_namespace, f.marketplace_name
            from private.finances_amount_details f
        where f.is_activity and f.is_current
            and f.posted_date between p_month and (select last_day from month)
    ), covered as (
        select m.seller_namespace, m.marketplace_name, count(d.day) as days
        from marketplaces m
        left join private.reconciled_finances_days(
            p_month, (select last_day from month), p_marketplace
        ) d
            on (d.seller_namespace, d.marketplace_name)
                = (m.seller_namespace, m.marketplace_name)
        where p_marketplace is null or m.marketplace_name = p_marketplace
        group by 1, 2
    )
    select c.marketplace_name, bool_and(c.days = (select last_day from month) - p_month + 1)
    from covered c group by c.marketplace_name;
$$;

-- What the reports of a company month pin and total, one row per scope (marketplace and
-- currency), calculated once for the company month. With p_all_scopes the scopes are those of
-- the company's amounts and of its earlier reports of the month, or the empty scope (no
-- marketplace and currency) when there are none; without it, the one scope given.
-- A document's rows take the date of its earliest charge, which can be in another month, so
-- the reference calculation is not bounded. Every scope reads it, the month's amounts and the
-- coverage from the same materialized results: a company month costs one calculation, not one
-- per scope.
create function private.payout_report_inputs(
    p_company_id uuid, p_month date, p_all_scopes boolean, p_marketplace text, p_currency text
) returns table (
    marketplace_name text,
    currency text,
    sources uuid[],
    assignments uuid[],
    record_count integer,
    source_amount numeric,
    fee_amount numeric,
    company_amount numeric,
    missing_fee boolean,
    coverage_complete boolean
) language sql stable as $$
    with indirect as materialized (
        select * from private.indirect_financial_amounts(null, null)
    ), amounts as materialized (
        -- Direct amounts are bounded by the month: their identity is a Finances transaction,
        -- never a document that another month names.
        select f.marketplace_name, f.currency, f.company_id, f.outcome, f.source_amount,
            f.fee_amount, f.company_amount, f.fee_status, f.source_versions, f.assignment_versions
        from (
            select * from private.direct_financial_amounts(null, null)
            union all select * from indirect
        ) f
        where f.posted_date >= p_month and f.posted_date < (p_month + interval '1 month')::date
            and (p_marketplace is null or (f.marketplace_name, f.currency)
                = (p_marketplace, p_currency))
    ), scopes as (
        select marketplace_name, currency from amounts
        where p_all_scopes and company_id = p_company_id and outcome in ('COMPANY', 'SELBOX')
        union
        select marketplace_name, currency from public.company_payout_reports
        where p_all_scopes and company_id = p_company_id and month = p_month
            and currency is not null
    ), requested as (
        -- The one scope given, or the empty scope of a company month without amounts.
        select * from scopes
        union all select p_marketplace, p_currency where not exists (select from scopes)
    ), documents as materialized (
        -- All matching costs are dated to the earliest charge. A later month's
        -- reconciliation still reads the invoice/report and its ownership.
        select distinct u.id, u.current_version_id, c.marketplace_name, c.currency,
            case when c.route in ('STORAGE', 'AGED_STORAGE') then c.marketplace_name end
                as marketplace_key
        from private.finances_amount_details c join private.source_units u
            on u.source = c.route and u.seller_namespace = c.seller_namespace
                and u.amazon_scope = c.amazon_scope
            and u.unit_key = private.document_unit_key(
                c.route, c.reference_id, c.covered_month
            ) collate "default"
        where c.is_current and c.is_activity
            and c.posted_date >= p_month
            and c.posted_date < (p_month + interval '1 month')::date
    ), coverage as materialized (
        select * from private.payout_finances_coverage(p_month, p_marketplace)
    )
    select s.marketplace_name, s.currency, i.*,
        (select bool_and(c.complete) from coverage c
            where s.marketplace_name is null or c.marketplace_name = s.marketplace_name)
    from requested s cross join lateral (
        with scoped as materialized (
            select * from amounts f where s.marketplace_name is null
                or (f.marketplace_name, f.currency) = (s.marketplace_name, s.currency)
        ), reference_units as (
            select * from documents d where s.marketplace_name is null
                or (d.marketplace_name, d.currency) = (s.marketplace_name, s.currency)
        ), dependencies as (
            select source_versions, assignment_versions from scoped
            union all select f.source_versions, f.assignment_versions
            from indirect f join reference_units u on u.id = f.unit_id and u.currency = f.currency
                and (u.marketplace_key is null or u.marketplace_key = f.marketplace_name)
        ), source_ids as (
            select unnest(source_versions) id from dependencies
            union select current_version_id from reference_units
            union select u.current_version_id from private.source_units u
                join private.finances_transactions f on f.version_id = u.current_version_id
                where f.posted_date >= p_month
                    and f.posted_date < (p_month + interval '1 month')::date
                    and (s.marketplace_name is null or f.marketplace_name = s.marketplace_name)
        ), assignment_ids as (
            select unnest(assignment_versions) id from dependencies
            union select k.current_version_id from public.assignment_keys k
                join public.assignment_versions v on v.id = k.current_version_id
                where s.currency is null and v.company_id = p_company_id
        )
        select array(select id from source_ids where id is not null order by id) as sources,
            array(select id from assignment_ids where id is not null order by id) as assignments,
            count(*)::integer as record_count, coalesce(sum(source_amount), 0) as source_amount,
            coalesce(sum(fee_amount), 0) as fee_amount,
            coalesce(sum(company_amount), 0) as company_amount,
            bool_or(fee_status = 'MISSING_FEE') as missing_fee
        from scoped where company_id = p_company_id and outcome = 'COMPANY'
    ) i;
$$;

-- Write the reports of a company month from its inputs, scope by scope: reuse the latest
-- report of a scope when it pinned the same versions, issue a new one otherwise. The callers
-- hold the inputs lock and have checked the company month.
create function private.write_payout_reports(
    p_company_id uuid, p_month date, p_all_scopes boolean, p_marketplace text, p_currency text
) returns table (report_id uuid, created boolean)
language plpgsql set search_path = '' as $$
declare previous public.company_payout_reports; scope record;
begin
    for scope in select * from private.payout_report_inputs(
        p_company_id, p_month, p_all_scopes, p_marketplace, p_currency
    ) order by marketplace_name, currency loop
        if scope.coverage_complete is not true then
            raise exception 'Incomplete reconciled Finances source coverage'
                using errcode = '23514', detail = 'SOURCE_REQUIRED';
        end if;
        if scope.missing_fee then raise exception 'Company is missing service fee coverage'
            using errcode = '23514', detail = 'SETUP_REQUIRED'; end if;
        if scope.currency is null and scope.record_count > 0
            then raise exception 'Monetary reports require a marketplace and currency'
                using errcode = '23514'; end if;
        select * into previous from public.company_payout_reports h
            where h.company_id = p_company_id and h.month = p_month
                and h.marketplace_name is not distinct from scope.marketplace_name
                and h.currency is not distinct from scope.currency
            order by h.created_at desc, h.id desc limit 1;
        if previous.id is not null and scope.sources = array(select version_id::uuid
            from private.payout_report_source_versions p where p.report_id = previous.id order by 1)
            and scope.assignments = array(select version_id::uuid
                from private.payout_report_assignment_versions p
                where p.report_id = previous.id order by 1)
        then
            return query select previous.id::uuid, false;
            continue;
        end if;
        report_id := private.uuid7();
        insert into public.company_payout_reports (
            id, company_id, marketplace_name, currency, month, record_count, source_version_count,
            assignment_version_count, source_amount, fee_amount, company_amount
        ) values (
            report_id, p_company_id, scope.marketplace_name, scope.currency, p_month,
            scope.record_count, cardinality(scope.sources), cardinality(scope.assignments),
            scope.source_amount, scope.fee_amount, scope.company_amount
        );
        insert into private.payout_report_source_versions select report_id, v.unit_id, v.id
            from private.source_unit_versions v where v.id = any(scope.sources);
        insert into private.payout_report_assignment_versions select report_id, v.key_id, v.id
            from public.assignment_versions v where v.id = any(scope.assignments);
        created := true;
        return next;
    end loop;
end;
$$;

-- Publish the report of one company month, marketplace and currency from the current
-- versions, or reuse the latest report of that scope when it pinned the same versions.
-- A scope without marketplace and currency is the empty report of a company month.
create function private.publish_company_payout_report(
    p_company_id uuid, p_month date, p_marketplace text, p_currency text
) returns table (report_id uuid, created boolean)
language plpgsql set search_path = '' as $$
begin
    perform private.require_read_committed();
    perform private.lock_payout_inputs_exclusive();
    perform private.require_mature_month(p_month);
    if p_company_id is null or not private.payout_month_eligible(p_company_id, p_month) then
        raise exception
            'Payout reports require a current assignment or an issued report for that month'
            using errcode = '23514';
    end if;
    if (p_currency is null) <> (p_marketplace is null) then
        raise exception 'Provide both marketplace and currency for a monetary scope'
            using errcode = '23514';
    end if;
    return query select * from private.write_payout_reports(
        p_company_id, p_month, false, p_marketplace, p_currency
    );
end;
$$;

-- The records of a report: its company's outcomes, recalculated from the pinned source and
-- assignment versions. A caller reads the reports of the own company, an administrator all.
-- It returns the fields a report shows and not the complete outcome row. Measured on the
-- largest report (22,013 records), the complete row made the totals 13 to 55 % slower: the
-- rows are twice as wide, and naming the seller account reads the unit of every amount.
create function private.payout_report_records(
    p_report_id uuid, p_from date default null, p_amount_types text[] default null
)
returns table (
    source text,
    source_row_id uuid,
    source_version_id uuid,
    unit_id uuid,
    key_id uuid,
    assignment_version_id uuid,
    fee_period_id uuid,
    sku text,
    marketplace_name text,
    posted_date date,
    amount_type text,
    currency text,
    base_amount numeric,
    tax_amount numeric,
    source_amount numeric,
    quantity numeric,
    fee_base numeric,
    fee_rate_percent numeric,
    fee_amount numeric,
    company_amount numeric,
    fee_status text
)
language plpgsql stable security definer set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
declare
    r public.company_payout_reports;
    source_ids uuid[];
    assignment_ids uuid[];
begin
    select * into r from public.company_payout_reports where id = p_report_id;
    if not found or not coalesce(
        private.is_administrator() or private.caller_company_id() = r.company_id, false
    ) then
        raise exception 'Report access required' using errcode = '42501';
    end if;
    -- Passing pin arrays as ordinary arguments allows the planner to inline the
    -- allocation and push the report filters into its source and owner joins.
    source_ids := array(
        select p.version_id::uuid from private.payout_report_source_versions p
            where p.report_id = r.id
    );
    assignment_ids := array(
        select p.version_id::uuid from private.payout_report_assignment_versions p
            where p.report_id = r.id
    );
    return query select f.source, f.source_row_id, f.source_version_id, f.unit_id, f.key_id,
        f.assignment_version_id, f.fee_period_id, f.sku, f.marketplace_name, f.posted_date,
        f.amount_type, f.currency, f.base_amount, f.tax_amount, f.source_amount, f.quantity,
        f.fee_base, f.fee_rate_percent, f.fee_amount, f.company_amount, f.fee_status
    from private.calculate_amounts(source_ids, assignment_ids, greatest(r.month, p_from),
        (r.month + interval '1 month')::date, r.marketplace_name,
        nullif(p_amount_types, '{}'), p_include_dependencies => false) f
    where f.company_id = r.company_id
        and (f.marketplace_name, f.currency) = (r.marketplace_name, r.currency);
end;
$$;

-- The database chooses source versions and computes amounts for each company month.
-- Reuse an immutable report when its scope and complete input versions match.
create function private.generate_company_payout_reports(p_company_id uuid, p_month date)
returns table (report_id uuid, created boolean)
language plpgsql volatile security invoker set search_path = '' as $$
begin
    perform private.require_read_committed();
    perform private.require_mature_month(p_month);
    if p_company_id is null or not exists(select 1 from public.companies where id = p_company_id)
        then
        raise exception 'A valid company is required' using errcode = '22023';
    end if;
    -- The input guard keeps ownership and source selections stable across every
    -- report in this company/month, including an explicitly empty scope.
    perform private.lock_payout_inputs_exclusive();
    if not private.payout_month_eligible(p_company_id, p_month) then return; end if;
    return query select * from private.write_payout_reports(p_company_id, p_month, true, null, null);
end;
$$;

-- Supported publishers invalidate after completing their source/SKU writes.
-- Serialize those short metadata tails so overlapping company/month sets cannot
-- lock refresh rows in opposing orders; source preparation remains concurrent.
create function private.lock_payout_refresh_requests() returns void
language sql volatile security invoker set search_path = '' as $$
    select pg_advisory_xact_lock(private.payout_lock_key('requests'));
$$;

-- This source lookup is used only to bootstrap companies with no refresh state.
-- Completed companies use indexed month frontiers on later scheduler ticks.
-- Reconciled Finance coverage and current posting dates both contribute: rolling
-- observations may precede the first independently reconciled interval. Parent
-- versions suffice; there is no need to scan the amounts.
create function private.first_payout_source_month() returns date
language sql stable security invoker set search_path = '' as $$
    select date_trunc('month', min(source_date))::date from (
        select min(a.reconciliation_start_date) as source_date
            from private.source_preprocess_batches p
        join private.source_acquisitions a on a.id = p.acquisition_id
        union all
        select min(v.posted_date) from private.source_units t
        join private.finances_transactions v on v.version_id = t.current_version_id
        union all
        select min(r.month) from public.company_payout_reports r
        union all
        select min(s.month) from private.payout_report_refresh_state s
        where private.payout_company_eligible(s.company_id)
    ) dates;
$$;

-- Keep the queue complete without reading history: every company with a current
-- assignment continues from its last month to the first month that is not yet mature
-- (kept as pending metadata). A company without months starts at the first source month,
-- which is itself the only month while no month is mature. A company without a current
-- assignment keeps only the months it has reports for: operational state is disposable,
-- and a new assignment queues the known months again.
create function private.ensure_payout_report_months() returns void
language plpgsql volatile security invoker set search_path = '' as $$
declare
    frontier date := (private.latest_mature_month() + interval '1 month')::date;
    ineligible uuid[];
begin
    perform private.lock_payout_inputs_shared();
    perform private.lock_payout_refresh_requests();
    ineligible := array(
        select c.id::uuid from public.companies c where not private.payout_company_eligible(c.id)
    );
    if cardinality(ineligible) > 0 then
        delete from private.payout_report_refresh_state s
        where s.company_id = any(ineligible) and not exists (
            select 1 from public.company_payout_reports r
            where r.company_id = s.company_id and r.month = s.month
        );
    end if;
    insert into private.payout_report_refresh_state (company_id, month)
    select c.id, m.month::date
    from public.companies c
    cross join lateral (
        select max(s.month) as month from private.payout_report_refresh_state s
        where s.company_id = c.id and s.month <= frontier
    ) last
    cross join lateral (
        select case when last.month is null
            then (select private.first_payout_source_month()) end as month
    ) source
    cross join lateral generate_series(
        coalesce(last.month + interval '1 month', source.month::timestamp),
        greatest(frontier, source.month)::timestamp, interval '1 month'
    ) m(month)
    where c.id <> all(ineligible)
    order by c.id, m.month
    on conflict (company_id, month) do nothing;
end;
$$;

-- Queue the given months for every company that can have a report in them. A source
-- publication names the months it changed, including months that are not mature yet.
create function private.request_payout_report_refresh(p_months date[])
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare
    frontier date := (private.latest_mature_month() + interval '1 month')::date;
    first_requested date;
begin
    if p_months is null then
        raise exception 'Payout refresh requires finite calendar months' using errcode = '22023';
    end if;
    perform private.require_value(m.month::text, 'private.month_start',
        'Payout refresh requires finite calendar months') from unnest(p_months) m(month);
    if cardinality(p_months) = 0 then return; end if;
    perform private.ensure_payout_report_months();
    select min(m.month) into first_requested from unnest(p_months) m(month);
    -- An older backfill extends each company's history back to the earliest requested
    -- month, once, rather than rediscovering every historical company month on each idle run.
    insert into private.payout_report_refresh_state (company_id, month)
    select c.id, m.month::date
    from public.companies c
    cross join lateral (
        select min(s.month) as month from private.payout_report_refresh_state s
        where s.company_id = c.id
    ) first
    cross join lateral generate_series(
        first_requested::timestamp,
        least((first.month - interval '1 month')::date, frontier)::timestamp, interval '1 month'
    ) m(month)
    where first.month > first_requested and private.payout_company_eligible(c.id)
    order by c.id, m.month
    on conflict (company_id, month) do nothing;
    insert into private.payout_report_refresh_state as s (company_id, month)
    select c.id, m.month from public.companies c cross join (select distinct month
        from unnest(p_months) m(month)) m
    where private.payout_month_eligible(c.id, m.month)
    order by c.id, m.month
    on conflict (company_id, month) do update
    set pending = true,
        next_attempt_at = case when s.pending
            then least(s.next_attempt_at, excluded.next_attempt_at)
            else excluded.next_attempt_at end,
        failure_count = 0;
end;
$$;

-- Queue every month of the given companies, or of all companies. A source change can alter
-- older months (customer orders, removals), and an assignment change any month of the
-- companies it names. Acquisitions alone never call this and invent no financial history.
create function private.request_all_payout_report_refreshes(p_companies uuid[] default null)
returns void language plpgsql volatile security invoker set search_path = '' as $$
begin
    perform private.ensure_payout_report_months();
    update private.payout_report_refresh_state
    set pending = true,
        next_attempt_at = case when pending
            then least(next_attempt_at, clock_timestamp()) else clock_timestamp() end,
        failure_count = 0
    where p_companies is null or company_id = any(p_companies);
end;
$$;

-- Request a refresh of every month of the companies that the given SKU keys affect: those
-- their versions name, and those whose reports pin the keys or sources with the SKUs. A
-- newly assigned SKU may be present in ledger or order rows outside its posting month.
create function private.request_payout_refresh_for_skus(p_key_ids uuid[]) returns void
language plpgsql set search_path = '' as $$
declare owners uuid[];
begin
    if cardinality(p_key_ids) = 0 then return; end if;
    select array(select distinct company_id::uuid from (
        select v.company_id from public.assignment_versions v where v.key_id = any(p_key_ids)
        union all select r.company_id from private.payout_report_assignment_versions p
        join public.company_payout_reports r on r.id = p.report_id where p.key_id = any(p_key_ids)
        union all select r.company_id from private.payout_report_source_versions p
        join public.company_payout_reports r on r.id = p.report_id
        join private.finances_amounts a on a.version_id = p.version_id and a.route = 'SKU'
        join public.assignment_keys k on k.kind = 'SKU' and k.native_id = a.sku
            where k.id = any(p_key_ids)
        union all select r.company_id from private.payout_report_source_versions p
        join public.company_payout_reports r on r.id = p.report_id
            join private.inventory_ledger_rows l on l.version_id = p.version_id
        join public.assignment_keys k on k.kind = 'SKU' and k.native_id = l.sku
            where k.id = any(p_key_ids)
    ) owner where company_id is not null) into owners;
    perform private.request_all_payout_report_refreshes(owners);
end;
$$;

-- Publish up to p_limit pending company months. The worker holds the inputs lock
-- exclusively and every request takes it shared first, so no request reaches a company
-- month while the worker publishes it.
create function private.refresh_company_payout_reports(p_limit integer default 10)
returns table (
    checked_count integer, created_count integer, reused_count integer, failed_count integer
)
language plpgsql volatile security invoker set search_path = '' as $$
declare latest_month date := private.latest_mature_month(); item record;
    month_created integer; month_reused integer;
    failed_sqlstate text; failed_message text; failed_detail text; ready_at timestamptz;
begin
    if p_limit is null or p_limit not between 1 and 100 then
        raise exception 'Payout refresh limit must be between 1 and 100' using errcode = '22023';
    end if;
    perform private.require_read_committed();
    checked_count := 0; created_count := 0; reused_count := 0; failed_count := 0;
    if not pg_try_advisory_xact_lock(private.payout_lock_key('refresh'))
        or not pg_try_advisory_xact_lock(private.payout_lock_key('inputs')) then
        return next;
        return;
    end if;
    perform private.ensure_payout_report_months();
    -- A stable bound allows the partial index to exclude future retries. Newly
    -- discovered work is eligible immediately, including within this statement.
    ready_at := clock_timestamp();
    for item in
        select s.company_id, s.month from private.payout_report_refresh_state s
        where s.pending and s.month <= latest_month and s.next_attempt_at <= ready_at
        order by s.next_attempt_at, s.month, s.company_id limit p_limit
    loop
        checked_count := checked_count+1;
        failed_sqlstate := null; failed_message := null;
        begin
            select count(*) filter (where generated.created), count(*)
                filter (where not generated.created)
            into month_created, month_reused
            from private.generate_company_payout_reports(item.company_id, item.month) generated;
            set constraints public.complete_company_payout_report immediate;
            set constraints public.complete_company_payout_report deferred;
        exception when others then
            failed_sqlstate := sqlstate; failed_message := left(sqlerrm, 1000);
            -- Known worker failures supply a structured reason. Exception prose
            -- remains private and never determines the public operational code.
            get stacked diagnostics failed_detail = pg_exception_detail;
        end;
        if failed_sqlstate is null then
            update private.payout_report_refresh_state
            set pending = false, next_attempt_at = clock_timestamp(),
                last_attempt_at = clock_timestamp(), last_success_at = clock_timestamp(),
                last_error_sqlstate = null, last_error_message = null, last_failure_reason = null,
                failure_count = 0
            where company_id = item.company_id and month = item.month;
            created_count := created_count+month_created;
            reused_count := reused_count+month_reused;
        else
            update private.payout_report_refresh_state
            set last_attempt_at = clock_timestamp(), last_error_sqlstate = failed_sqlstate,
                last_error_message = failed_message,
                last_failure_reason = private.classify_payout_failure(failed_detail),
                next_attempt_at = clock_timestamp()+least(interval '6 hours',
                    interval '5 minutes'*power(2, least(failure_count, 7))),
                failure_count = failure_count+1
            where company_id = item.company_id and month = item.month;
            failed_count := failed_count+1;
        end if;
    end loop;
    return next;
end;
$$;

-- The scheduler's entry point: the worker for one company month at a time, each in its own
-- transaction. A fee, assignment or source publication then waits for one company month,
-- not for the whole run. The run ends when nothing is ready or another session holds a lock
-- the worker tries; what is left stays queued for the next run.
-- A procedure can commit only without a SET clause and with invoker rights. It has neither,
-- so every name in it is schema-qualified.
create procedure private.run_company_payout_refresh(p_limit integer default 10)
language plpgsql as $$
begin
    for attempt in 1..p_limit loop
        -- The worker tries its advisory locks; any other lock wait of a company month is short.
        set local lock_timeout = '5s';
        exit when (select r.checked_count from private.refresh_company_payout_reports(1) r) = 0;
        commit;
    end loop;
end;
$$;

-- The payout state of one company month: bounded operational facts, from which the browser
-- derives display statuses and messages.
create type public.payout_month_readiness as (
    company_id uuid, company_name text,
    month date, -- noqa: RF04
    eligible boolean, mature boolean,
    refresh_pending boolean, failure_count integer, failure_reason text,
    has_report boolean, has_activity boolean,
    last_success_at timestamptz, next_attempt_at timestamptz
);

-- The private reader exposes only the caller's companies and persisted reason codes.
create function private.payout_readiness(
    p_month date, p_company_ids uuid[], p_limit integer, p_offset bigint
) returns setof public.payout_month_readiness
language plpgsql stable security definer set search_path = '' as $$
declare
    administrator boolean := private.is_administrator();
    own_company uuid := private.caller_company_id();
begin
    perform private.require_account();
    perform private.require_value(p_month::text, 'private.month_start',
        'Choose the first day of a calendar month');
    perform private.validate_page_bounds(p_limit, p_offset, 100);
    perform private.validate_selection(p_company_ids);
    if cardinality(p_company_ids) > 100 then
        raise exception 'Choose at most 100 companies' using errcode = '22023';
    end if;
    if not administrator and exists (
        select 1 from unnest(p_company_ids) id where id is distinct from own_company
    ) then
        raise exception 'Company access required' using errcode = '42501';
    end if;
    return query
    with companies as materialized (
        select c.id, c.name, private.payout_company_eligible(c.id) as eligible
        from public.companies c
        where (administrator or c.id = own_company)
            and (p_company_ids is null or cardinality(p_company_ids) = 0
                or c.id = any(p_company_ids))
        order by c.name, c.id limit p_limit offset p_offset
    )
    select c.id::uuid, c.name::text, p_month, c.eligible,
        p_month <= private.latest_mature_month(), coalesce(s.pending, false),
        coalesce(s.failure_count, 0), s.last_failure_reason::text,
        r.has_report, r.has_activity, s.last_success_at, s.next_attempt_at
    from companies c
    left join private.payout_report_refresh_state s on s.company_id = c.id and s.month = p_month
    cross join lateral (
        select count(*)>0 as has_report,
            coalesce(bool_or(r.record_count>0), false) as has_activity
        from public.latest_company_payout_reports r
        where r.company_id = c.id and r.month = p_month
    ) r
    order by c.name, c.id;
end;
$$;

create function public.payout_readiness(
    p_month date, p_company_ids uuid[] default null, p_limit integer default 25,
    p_offset bigint default 0
) returns setof public.payout_month_readiness
language sql stable security invoker set search_path = '' as $$
    select * from private.payout_readiness(p_month, p_company_ids, p_limit, p_offset);
$$;

-- What blocks the payout of a company month: the amounts of one SKU in one marketplace
-- that have a fee base and no fee rate, with the days they span.
create type public.payout_setup_blocker as (
    sku text, fee_status text, marketplace_name text, first_date date, last_date date,
    amount_count bigint
);

-- Load actionable setup detail only when an administrator expands one blocked company/month.
-- Reuse the live authority/ownership/fee resolver; never expose these SKUs to members.
create function private.payout_setup_blockers(
    p_company_id uuid, p_month date, p_limit integer, p_offset bigint
) returns setof public.payout_setup_blocker
language plpgsql stable security definer set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
begin
    perform private.require_administrator();
    perform private.validate_page_bounds(p_limit, p_offset, 100);
    if p_company_id is null or not exists(select 1 from public.companies c
        where c.id = p_company_id) then
        raise exception 'Choose a valid company' using errcode = '22023';
    end if;
    perform private.require_mature_month(p_month);
    return query select c.sku::text, c.fee_status, c.marketplace_name,
        min(c.posted_date), max(c.posted_date), count(*)
    from private.direct_financial_amounts(null, null) c
    where c.posted_date >= p_month and c.posted_date < (p_month + interval '1 month')::date
        and c.fee_base is not null and c.fee_status = 'MISSING_FEE'
            and c.company_id = p_company_id
    group by c.sku, c.fee_status, c.marketplace_name
    order by c.sku, c.fee_status, c.marketplace_name limit p_limit offset p_offset;
end;
$$;

create function public.payout_setup_blockers(
    p_company_id uuid, p_month date, p_limit integer default 25, p_offset bigint default 0
) returns setof public.payout_setup_blocker
language sql stable security invoker set search_path = '' as $$
    select * from private.payout_setup_blockers(p_company_id, p_month, p_limit, p_offset);
$$;

-- Each month present in report history has a latest report, including
-- months whose only report is empty. RLS scopes this one snapshot to the caller.
create function public.payout_search_months() returns date[]
language plpgsql stable security invoker set search_path = '' as $$
begin
    perform private.require_account();
    return array(select distinct r.month::date from public.company_payout_reports r order by 1);
end;
$$;

-- A page of a report's records, newest first, with the number of records the type filter
-- selects. Every value is text. The caller reads the reports the policy allows.
create function public.payout_report_records(
    p_report_id uuid, p_limit integer default 50, p_offset bigint default 0,
    p_amount_types text[] default null
) returns jsonb language plpgsql stable security invoker set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
declare
    report public.company_payout_reports;
    month_end date;
    from_day date;
    exact_count integer;
    result jsonb;
begin
    if p_report_id is null then
        raise exception 'A report is required' using errcode = '22023';
    end if;
    perform private.validate_page_bounds(p_limit, p_offset);
    perform private.validate_selection(p_amount_types);
    select * into report from public.company_payout_reports where id = p_report_id;
    if not found then raise exception 'Report access required' using errcode = '42501'; end if;
    month_end := (report.month + interval '1 month - 1 day')::date;
    if nullif(p_amount_types, '{}') is null then
        exact_count := report.record_count;
        if p_offset >= exact_count then
            return jsonb_build_object('rows', '[]'::jsonb, 'total_count', exact_count::text);
        end if;
        -- Dense unfiltered reports commonly fill a complete page on their last day.
        if (month_end - report.month + 1)::bigint * (p_offset + p_limit) <= exact_count then
            from_day := month_end;
        end if;
    end if;
    loop
        with records as materialized (
            select * from private.payout_report_records(p_report_id, from_day, p_amount_types)
        ), page as (
            select * from records
            order by posted_date desc, source desc, source_row_id desc
            limit p_limit offset p_offset
        )
        select jsonb_build_object(
            'rows', coalesce((select jsonb_agg(private.jsonb_text_values(to_jsonb(p))
                order by p.posted_date desc, p.source desc, p.source_row_id desc)
                from page p), '[]'::jsonb),
            'total_count', coalesce(exact_count::text, (select count(*)::text from records)))
        into result;
        exit when from_day is null or jsonb_array_length(result->'rows') = p_limit;
        from_day := null;
    end loop;
    return result;
end;
$$;

-- The totals of a report by amount type, derived from the same immutable inputs as its
-- records. The grand totals are the report's own saved values.
create function public.payout_report_totals(
    p_report_id uuid, p_limit integer default 1000, p_offset bigint default 0
) returns jsonb
language plpgsql stable security invoker set search_path = ''
set plan_cache_mode = 'force_custom_plan' as $$
declare report public.company_payout_reports;
begin
    if p_report_id is null then
        raise exception 'A report is required' using errcode = '22023';
    end if;
    perform private.validate_page_bounds(p_limit, p_offset);
    select * into report from public.company_payout_reports r where r.id = p_report_id;
    if not found then raise exception 'Report access required' using errcode = '42501'; end if;
    return (
        with totals as (
            select report.currency,
                c.amount_type,
                sum(c.source_amount)::text as source_amount,
                sum(c.fee_amount)::text as fee_amount,
                sum(c.company_amount)::text as company_amount,
                count(*)::text as row_count,
                count(c.company_amount)::text as known_company_count
            from private.payout_report_records(p_report_id) c
            group by c.amount_type
        ), selected as materialized (
            select * from totals
            order by currency collate "C", amount_type collate "C" nulls first
            limit p_limit + 1 offset p_offset
        ), page as (
            select * from selected
            order by currency collate "C", amount_type collate "C" nulls first limit p_limit
        )
        select jsonb_build_object(
            'rows', coalesce((select jsonb_agg(to_jsonb(page)
                order by currency collate "C", amount_type collate "C" nulls first) from page),
                    '[]'::jsonb),
            'has_next', (select count(*) from selected) > p_limit
        )
    );
end;
$$;
-- Supabase installs pg_cron in its configured database, normally postgres.
-- Auxiliary databases in the same cluster still install the portable worker;
-- they cannot own another pg_cron extension or automatically register this job.
do $$
begin
    if current_database() is distinct from current_setting('cron.database_name', true) then
        raise notice 'pg_cron runs in another database; no payout schedule was created in %',
            current_database();
        return;
    end if;
    create extension if not exists pg_cron with schema pg_catalog;
    -- Both jobs run every five minutes: payouts at minutes 0, 5, 10, ..., assignments at
    -- 3, 8, 13, .... The assignment job takes the payout inputs lock; the payout job only
    -- tries that lock and ends its run when it is taken, so the two never start in the
    -- same second.
    perform cron.schedule('default-reference-assignments', '3-58/5 * * * *',
        'select private.default_reference_assignments()');
    -- One CALL and nothing else: pg_cron runs a single statement outside a transaction
    -- block, which the procedure needs to commit after each company month.
    perform cron.schedule('company-payout-reports', '*/5 * * * *',
        'call private.run_company_payout_refresh(10)');
end;
$$;

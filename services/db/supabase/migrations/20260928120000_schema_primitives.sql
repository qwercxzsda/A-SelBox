-- The private schema, database settings, value and vocabulary domains, constants, shared
-- helpers and argument validators, the generic integrity triggers and the payout input lock.

create schema private;
revoke all on schema private from public, anon, authenticated, service_role;
create extension if not exists btree_gist with schema extensions;

-- Planner settings for Supabase's Micro compute: 1 GB of memory on SSD storage. A random
-- page read costs about as much as a sequential one, and about three quarters of the memory
-- caches data. Review effective_cache_size when the compute size changes. The settings apply
-- to sessions that start after this migration.
do $$
begin
    execute format('alter database %I set random_page_cost = 1.1', current_database());
    execute format('alter database %I set effective_cache_size = %L', current_database(), '768MB');
end;
$$;

-- PostgreSQL 17 has no uuidv7(). Trusted Python writers normally supply IDs.
create function private.uuid7() returns uuid language plpgsql volatile
set search_path = '' as $$
declare microseconds bigint := floor(extract(epoch from clock_timestamp()) * 1000000)::bigint;
begin
    -- RFC 9562 layout: 48 bits of Unix milliseconds, the version, a 12-bit sub-millisecond
    -- fraction that orders values within one millisecond, then the variant and 62 random
    -- bits. The last 16 hex digits of a UUIDv4 are exactly that variant and those bits.
    -- Source publications still use the monotonic Python uuid.uuid7() generator.
    return (lpad(to_hex(microseconds / 1000), 12, '0') || '7'
        || lpad(to_hex((microseconds % 1000) * 4096 / 1000), 3, '0')
        || right(replace(gen_random_uuid()::text, '-', ''), 16))::uuid;
end;
$$;

-- Value rules. Each is stated once here, and every column of that kind uses the domain.
create domain public.local_uuid as uuid
check (
    substring(value::text from 15 for 1) = '7'
    and substring(value::text from 20 for 1) in ('8', '9', 'a', 'b')
);
create domain private.nonblank as text check (length(btrim(value)) > 0);
create domain private.sha256 as text collate "C" check (value ~ '^[0-9a-f]{64}$');
create domain private.exact_numeric as numeric
check (
    value::text not in ('NaN', 'Infinity', '-Infinity')
    and greatest(length(ltrim(split_part(abs(value)::text, '.', 1), '0')) + scale(value), 1) <= 1000
);
create domain private.month_start as date
check (isfinite(value) and extract(day from value) = 1);

-- Closed vocabularies are text domains, never enum types. Text equality is leakproof, so a
-- filter on one of these columns can run below a row-level security policy and use an index.
-- A domain also compares with plain text, so no read needs a cast. Stored codes compare
-- bytewise (collation "C", which wins over the default in a mixed expression); each of their
-- value lists sorts the same under "C" as under the database's ICU collation.
create domain public.marketplace_name as text collate "C" check (value in (
    'Amazon.com', 'Amazon.ca', 'Amazon.com.mx', 'Amazon.com.br', 'Amazon.co.uk',
    'Amazon.de', 'Amazon.fr', 'Amazon.it', 'Amazon.es', 'Amazon.nl',
    'Amazon.se', 'Amazon.pl', 'Amazon.com.be', 'Amazon.ie', 'Amazon.com.tr',
    'Amazon.ae', 'Amazon.sa', 'Amazon.eg', 'Amazon.in', 'Amazon.co.za',
    'Amazon.co.jp', 'Amazon.com.au', 'Amazon.sg',
    'Non-Amazon DE', 'Non-Amazon IT', 'Non-Amazon US'
));
create domain public.access_role as text collate "C"
check (value in ('administrator', 'member', 'unassigned'));
create domain public.assignment_kind as text collate "C"
check (value in ('SKU', 'CAMPAIGN', 'PROMOTION', 'SHIPMENT'));
create domain private.amazon_source as text collate "C" check (value in (
    'FINANCES', 'AD_INVOICE', 'STORAGE', 'AGED_STORAGE', 'REMOVAL_ORDER', 'INVENTORY_LEDGER',
    'CAMPAIGN', 'PROMOTION', 'SHIPMENT'
));
-- How a Finances amount finds its company: by one of its own identifiers, by the document
-- that itemizes it, or not at all (SELBOX).
create domain private.finances_route as text collate "C" check (value in (
    'SKU', 'FNSKU', 'ASIN', 'PROMOTION', 'SHIPMENT', 'CUSTOMER_ORDER',
    'AD_INVOICE', 'STORAGE', 'AGED_STORAGE', 'REMOVAL_ORDER', 'SELBOX'
));
create domain private.selbox_group as text collate "C"
check (value in ('ACCOUNT_FEE', 'BALANCE_MOVEMENT', 'TAX_RECLASSIFICATION'));
create domain private.amount_part as text collate "C" check (value in ('BASE', 'TAX', 'PROMO'));
create domain private.ad_program as text collate "C" check (value in (
    'SPONSORED_PRODUCTS', 'SPONSORED_BRANDS', 'SPONSORED_DISPLAY', 'SPONSORED_TV'
));
-- Why an amount could not reach a company. The outcome functions produce no other reason.
create domain private.difference_reason as text check (value in (
    'NO_ASSIGNMENT', 'REFERENCE_NOT_FOUND', 'ROUNDING', 'TOTALS_DIFFER',
    'CHARGED_IN_ANOTHER_MONTH', 'SPLIT_OWNERSHIP', 'LEDGER_MONTH_NOT_LOADED',
    'NOT_IN_LEDGER', 'NO_ID_ON_CHARGE'
));
-- Why the payout worker could not publish a company month. A publication that cannot
-- proceed states SETUP_REQUIRED or SOURCE_REQUIRED in its error detail; any other failure
-- is a PROCESSING_FAILED.
create domain private.payout_failure_reason as text collate "C"
check (value in ('SETUP_REQUIRED', 'SOURCE_REQUIRED', 'PROCESSING_FAILED'));
create function private.classify_payout_failure(p_error_detail text)
returns private.payout_failure_reason language plpgsql immutable set search_path = '' as $$
begin
    return coalesce(p_error_detail, 'PROCESSING_FAILED')::private.payout_failure_reason;
exception when check_violation then
    return 'PROCESSING_FAILED';
end;
$$;

-- The areas of the workspace whose change tokens the client polls. The function is the
-- one list: the domain accepts exactly these names, and a poll without arguments reads all.
create function private.workspace_areas() returns text[]
language sql immutable parallel safe
return array['finances', 'references', 'fees', 'inventory', 'payouts'];
create domain private.workspace_area as text collate "C"
check (value = any(private.workspace_areas()));
-- Fees and payouts also have a token per company; the other areas have one token.
create function private.workspace_area_is_per_company(p_area text) returns boolean
language sql immutable parallel safe
return p_area in ('fees', 'payouts');

-- Currencies are constants: the currencies of Amazon's marketplaces and their minor units.
-- The function is the one list. It inlines into its callers, so reading a currency's
-- precision costs no join, and the domain accepts exactly the listed codes (or no value).
create function private.currency_decimals(p_code text) returns integer
language sql immutable parallel safe
return case
    when p_code = 'JPY' then 0
    when p_code in (
        'AED', 'AUD', 'BRL', 'CAD', 'EGP', 'EUR', 'GBP', 'INR',
        'MXN', 'PLN', 'SAR', 'SEK', 'SGD', 'TRY', 'USD', 'ZAR'
    ) then 2
end;
create domain private.currency_code as text collate "C"
check (value is null or private.currency_decimals(value) is not null);

-- Date filters select whole UTC days, both ends included. A missing bound is open. The
-- function inlines, so a bound still becomes an index condition on the instant.
create function private.within_utc_days(p_instant timestamptz, p_from date, p_to date)
returns boolean language sql immutable parallel safe
return (p_from is null or p_instant >= p_from::timestamp at time zone 'UTC')
and (p_to is null or p_instant < (p_to + 1)::timestamp at time zone 'UTC');

-- An instant as ISO 8601 UTC text with microseconds, for JSON rows that keep exact values.
create function private.utc_text(p_instant timestamptz) returns text
language sql stable parallel safe
return to_char(p_instant at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"');

-- A JSON object with every value as text, so numbers keep their exact digits in a client.
-- It costs about 10 microseconds for a row of twenty values.
create function private.jsonb_text_values(p_object jsonb) returns jsonb
language sql immutable parallel safe
return (select jsonb_object_agg(key, value) from jsonb_each_text(p_object));

-- The key of the unit that itemizes a charge: the covered month of a storage report,
-- Amazon's ID of an advertising invoice or a removal order. Other routes name no document.
-- The function inlines, and like every inlined function its text result takes the
-- collation of its arguments: "C" from the route vocabulary. A caller that compares the
-- key with source_units.unit_key therefore writes COLLATE "default" after the call, or
-- that column's index cannot serve the comparison.
create function private.document_unit_key(p_route text, p_reference_id text, p_covered_month date)
returns text language sql stable parallel safe
return case
    when p_route in ('STORAGE', 'AGED_STORAGE') then to_char(p_covered_month, 'YYYY-MM')
    when p_route in ('AD_INVOICE', 'REMOVAL_ORDER') then p_reference_id
end;

-- Storage reports itemize each marketplace separately.
create function private.document_marketplace_key(p_route text, p_marketplace text)
returns text language sql immutable parallel safe
return case when p_route in ('STORAGE', 'AGED_STORAGE') then p_marketplace else '' end;

-- Argument rules of the API. A function validates once, before its query.
-- An argument of a closed vocabulary or value rule must be a value of that domain. A
-- mistyped value fails with the caller's message instead of selecting nothing.
create function private.require_value(p_value text, p_domain regtype, p_message text)
returns void language plpgsql immutable set search_path = '' as $$
begin
    if p_value is null then
        raise check_violation;
    end if;
    execute format('select $1::%s', p_domain) using p_value;
exception when check_violation or data_exception then
    raise exception '%', p_message using errcode = '22023';
end;
$$;

create function private.validate_page_bounds(
    p_limit integer, p_offset bigint default 0, p_max_limit integer default 1000
) returns void
language plpgsql immutable parallel safe security invoker set search_path = '' as $$
begin
    if p_limit is null or p_limit < 1 or p_limit > p_max_limit then
        raise exception 'Page size must be between 1 and %', p_max_limit using errcode = '22023';
    end if;
    if p_offset is null or p_offset < 0 or p_offset > 9007199254740991 then
        raise exception 'Page offset must be a non-negative safe integer' using errcode = '22023';
    end if;
end;
$$;

-- A selection is a list of exact values: one dimension, no null.
create function private.validate_selection(p_values anyarray) returns void
language plpgsql immutable parallel safe security invoker set search_path = '' as $$
begin
    if array_ndims(p_values) > 1 then
        raise exception 'Selection filters must be one-dimensional arrays' using errcode = '22023';
    end if;
    if array_position(p_values, null) is not null then
        raise exception 'Selection filters must not contain null values' using errcode = '22023';
    end if;
end;
$$;

create function private.reject_mutation() returns trigger language plpgsql
set search_path = '' as $$
begin
    raise exception '% is immutable', tg_table_name using errcode = '23514';
end;
$$;

-- A parent row states how many child rows it has; that child set is complete and frozen.
-- freeze_child_rows rejects an insert beyond the stated count, and check_child_count
-- rejects, at the end of the transaction, a parent with fewer rows. Both take the parent
-- table, its count column and the child's foreign key column as trigger arguments.
-- The guard counts each affected parent once per INSERT statement, not once per child
-- row: publishers insert each complete child set in one statement. Immutable rows never
-- reopen slots.
create function private.freeze_child_rows() returns trigger language plpgsql
set search_path = '' as $$
declare expected integer; actual bigint; parent_id uuid;
begin
    for parent_id in execute format('select distinct %I from inserted_children order by %I',
        tg_argv[2], tg_argv[2]) loop
        -- Compatible with the inserted children's FK key-share locks, while
        -- serializing the guards that address the same parent.
        execute format('select %I from %s where id = $1 for no key update', tg_argv[1], tg_argv[0])
            into expected using parent_id;
        if expected is null then raise exception 'Missing version parent'
            using errcode = '23503'; end if;
        execute format('select count(*) from %I.%I where %I = $1', tg_table_schema, tg_table_name,
            tg_argv[2])
            into actual using parent_id;
        if actual > expected then
            raise exception 'Published child rows are frozen' using errcode = '23514';
        end if;
    end loop;
    return null;
end;
$$;
create function private.check_child_count() returns trigger language plpgsql
set search_path = '' as $$
declare expected integer; actual integer; parent_id uuid;
begin
    parent_id := (to_jsonb(new)->>'id')::uuid;
    expected := (to_jsonb(new)->>tg_argv[1])::integer;
    execute format('select count(*) from %s where %I = $1', tg_argv[0], tg_argv[2]) into actual
        using parent_id;
    if actual <> expected then raise exception 'Incomplete child rows: %', tg_table_name
        using errcode = '23514'; end if;
    return null;
end;
$$;

create function private.require_read_committed() returns void language plpgsql
set search_path = '' as $$
begin
    if current_setting('transaction_isolation') <> 'read committed' then
        raise exception 'Source and payout publication require READ COMMITTED isolation'
            using errcode = '25000';
    end if;
end;
$$;

-- Advisory lock keys of payout work: 'inputs', 'requests' and 'refresh'.
create function private.payout_lock_key(p_name text) returns bigint
language sql immutable parallel safe
return hashtextextended('company_payout_' || p_name, 0);

-- The inputs lock: what a payout report is calculated from does not change while one is
-- calculated. A publisher of sources, fees or assignments takes it shared, before any row
-- lock. Report generation and the default-assignment job take it exclusively, and the
-- worker tries it and gives up its run when it is taken. State acknowledgments therefore
-- cannot deadlock with a multi-day publication waiting to request those same state rows.
create function private.lock_payout_inputs_shared() returns void
language sql volatile security invoker set search_path = '' as $$
    select pg_advisory_xact_lock_shared(private.payout_lock_key('inputs'));
$$;
create function private.lock_payout_inputs_exclusive() returns void
language sql volatile security invoker set search_path = '' as $$
    select pg_advisory_xact_lock(private.payout_lock_key('inputs'));
$$;

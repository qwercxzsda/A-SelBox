-- Companies and application accounts: who the caller is, the account directory, membership,
-- and company creation and deletion.

create table public.companies (
    id public.local_uuid primary key default private.uuid7(),
    name private.nonblank not null, -- noqa: RF04
    created_at timestamptz not null default now()
);
create table public.app_accounts (
    user_id uuid primary key references auth.users (id) on delete cascade,
    access_role public.access_role not null default 'unassigned',
    company_id public.local_uuid references public.companies (id),
    created_at timestamptz not null default now(),
    check ((access_role = 'member') = (company_id is not null))
);
create index app_accounts_company_idx on public.app_accounts (company_id);

-- Who the caller is. Authorization comes from database state, never from user-editable JWT
-- metadata. These two functions are the only places that resolve the caller. They read
-- settings and the accounts table and nothing else, so they are parallel safe: a policy
-- that calls one does not keep an administrator's read from scanning in parallel.

-- May read and change everything: a registered administrator, or a trusted session. The
-- sync service and database managers connect as a role that owns the application tables.
-- Inside a definer function current_user is that owner, so the session's role is tested.
create function private.is_administrator() returns boolean
language sql stable parallel safe security definer set search_path = '' as $$
    select pg_has_role(
        coalesce(nullif(current_setting('role', true), 'none'), session_user::text)::name,
        (select c.relowner from pg_class as c where c.oid = 'public.app_accounts'::regclass),
        'USAGE'
    ) or exists (
        select 1 from public.app_accounts a
        where a.user_id = (select auth.uid()) and a.access_role = 'administrator'
    );
$$;

-- The member's company; null for everyone else. A member belongs to exactly one company
-- and reads only that company's data.
create function private.caller_company_id() returns uuid
language sql stable parallel safe security definer set search_path = '' as $$
    select a.company_id from public.app_accounts a
    where a.user_id = (select auth.uid()) and a.access_role = 'member';
$$;

create policy app_accounts_read on public.app_accounts for select to authenticated
using ((select private.is_administrator()) or user_id = (select auth.uid()));
create policy companies_read on public.companies for select to authenticated
using ((select private.is_administrator()) or id = (select private.caller_company_id()));

-- Guards for what only an administrator, or only an administrator or a member, may do.
create function private.require_administrator() returns void
language plpgsql stable security invoker set search_path = '' as $$
begin
    if not private.is_administrator() then
        raise exception 'Administrator access required' using errcode = '42501';
    end if;
end;
$$;

create function private.require_account() returns void
language plpgsql stable security invoker set search_path = '' as $$
begin
    if not private.is_administrator() and private.caller_company_id() is null then
        raise exception 'Application account access required' using errcode = '42501';
    end if;
end;
$$;

-- Application company creation is idempotent without restricting trusted imports.
-- The name lock serializes equivalent requests; existing display spelling wins.
create function private.create_company(p_name text)
returns table (id uuid, name text, created boolean)
language plpgsql security definer set search_path = '' as $$
declare
    cleaned_name text;
    normalized_name text;
    company public.companies;
begin
    perform private.require_administrator();
    cleaned_name := regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
    if cleaned_name is null or char_length(cleaned_name) not between 1 and 200 then
        raise exception 'Company name must contain 1 to 200 characters' using errcode = '22023';
    end if;
    normalized_name := lower(cleaned_name);
    perform pg_advisory_xact_lock(1936028271, hashtext(normalized_name));
    select * into company from public.companies as c
    where lower(regexp_replace(c.name, '^[[:space:]]+|[[:space:]]+$', '', 'g')) = normalized_name
    order by c.created_at, c.id limit 1;
    if found then
        return query select company.id::uuid, company.name::text, false;
        return;
    end if;
    insert into public.companies as c (name) values (cleaned_name) returning c.* into company;
    return query select company.id::uuid, company.name::text, true;
end;
$$;
create function public.create_company(p_name text)
returns table (id uuid, name text, created boolean)
language sql security invoker set search_path = '' as $$
    select * from private.create_company(p_name);
$$;

-- Deletion only removes an unused company. Historical assignments and pending
-- payouts remain dependencies even when the current company directory looks empty.
create function private.delete_company(p_company_id uuid)
returns table (id uuid, deleted boolean)
language plpgsql security definer set search_path = '' as $$
declare
    blockers jsonb;
begin
    perform private.require_administrator();
    if p_company_id is null then
        raise exception 'Company ID is required' using errcode = '22023';
    end if;
    -- Every company reference takes a conflicting FK key-share lock. Wait for
    -- earlier assignments, then count their committed rows before deciding.
    perform 1 from public.companies as c where c.id = p_company_id for update;
    if not found then
        return query select p_company_id, false;
        return;
    end if;
    select jsonb_agg(jsonb_build_object('code', dependencies.code, 'count', dependencies.count)
        order by dependencies.code collate "C")
    into blockers
    from (
        select 'members' as code, count(*) as count
        from public.app_accounts as a where a.company_id = p_company_id
        union all
        select 'assigned_skus', count(*)
        from private.current_sku_assignments as s where s.company_id = p_company_id
        union all
        select 'assignment_versions', count(*)
        from public.assignment_versions as v where v.company_id = p_company_id
        union all
        select 'payout_reports', count(*)
        from public.company_payout_reports as r where r.company_id = p_company_id
        union all
        select 'payout_refreshes', count(*)
        from private.payout_report_refresh_state as s where s.company_id = p_company_id
    ) as dependencies
    where dependencies.count > 0;
    if blockers is not null then
        raise exception 'Company cannot be deleted while it has linked records'
        using errcode = 'PT409', detail = jsonb_build_object(
            'code', 'COMPANY_DELETION_BLOCKED', 'reasons', blockers)::text;
    end if;
    begin
        delete from public.companies as c where c.id = p_company_id;
    exception when foreign_key_violation then
        -- Fail closed if a future restrictive FK has not yet gained a named reason.
        raise exception 'Company cannot be deleted while it has linked records'
        using errcode = 'PT409',
            detail = '{"code":"COMPANY_DELETION_BLOCKED","reasons":[{"code":"other_records","count":1}]}';
    end;
    return query select p_company_id, true;
end;
$$;
create function public.delete_company(p_company_id uuid)
returns table (id uuid, deleted boolean)
language sql security invoker set search_path = '' as $$
    select * from private.delete_company(p_company_id);
$$;

-- Signup grants no company access, regardless of user-editable Auth metadata.
create function private.create_unassigned_account() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    insert into public.app_accounts (user_id) values (new.id)
    on conflict (user_id) do nothing;
    return new;
end;
$$;
create trigger create_unassigned_account after insert on auth.users
for each row execute function private.create_unassigned_account();

insert into public.app_accounts (user_id)
select id from auth.users on conflict (user_id) do nothing;

-- Auth remains private. Only administrators can obtain the minimal email roster.
create type public.account_directory_entry as (
    user_id uuid, email text, access_role text,
    company_id uuid, created_at timestamptz, email_confirmed boolean
);
create function private.account_directory() returns setof public.account_directory_entry
language plpgsql stable security definer set search_path = '' as $$
begin
    perform private.require_administrator();
    return query
    select a.user_id, u.email::text, a.access_role::text, a.company_id::uuid,
        a.created_at, u.email_confirmed_at is not null
    from public.app_accounts as a join auth.users as u on u.id = a.user_id;
end;
$$;
create function public.account_directory() returns setof public.account_directory_entry
language sql stable security invoker set search_path = '' as $$
    select * from private.account_directory();
$$;

-- One guarded mutation replaces raw account writes. Lock before checking the
-- target's role so concurrent DB promotion cannot be overwritten by a member edit.
create function private.set_company_membership(
    p_user_id uuid, p_company_id uuid, p_expected_access_role text, p_expected_company_id uuid
) returns setof public.app_accounts
language plpgsql security definer set search_path = '' as $$
declare target public.app_accounts;
begin
    perform private.require_administrator();
    select * into target from public.app_accounts as a
    where a.user_id = p_user_id for update;
    if not found then
        raise exception 'Account not found' using errcode = 'P0002';
    end if;
    if target.access_role = 'administrator' then
        raise exception 'Administrator access can only be changed by the DB manager'
        using errcode = '42501';
    end if;
    if target.access_role is distinct from p_expected_access_role
        or target.company_id is distinct from p_expected_company_id then
        raise exception 'Account membership changed while editing' using errcode = 'PT409';
    end if;
    return query
    update public.app_accounts as a
    set access_role = case when p_company_id is null then 'unassigned' else 'member' end,
        company_id = p_company_id
    where a.user_id = p_user_id returning a.*;
end;
$$;
create function public.set_company_membership(
    p_user_id uuid, p_company_id uuid, p_expected_access_role text, p_expected_company_id uuid
)
returns setof public.app_accounts
language sql security invoker set search_path = '' as $$
    select * from private.set_company_membership(
        p_user_id, p_company_id, p_expected_access_role, p_expected_company_id
    );
$$;

-- There is deliberately no public wrapper or application-role execution grant.
-- DB managers call this through the trusted Python repository with DB credentials.
create function private.set_administrator_access(p_user_id uuid, p_enabled boolean)
returns setof public.app_accounts
language plpgsql security invoker set search_path = '' as $$
declare target public.app_accounts;
begin
    if p_enabled is null then
        raise exception 'Administrator access must be enabled or disabled'
        using errcode = '22023';
    end if;
    select * into target from public.app_accounts as a
    where a.user_id = p_user_id for update;
    if not found then
        raise exception 'Account not found' using errcode = 'P0002';
    end if;
    if p_enabled or target.access_role = 'administrator' then
        update public.app_accounts as a
        set access_role = case when p_enabled then 'administrator' else 'unassigned' end,
            company_id = null
        where a.user_id = p_user_id;
    end if;
    return query select * from public.app_accounts as a where a.user_id = p_user_id;
end;
$$;

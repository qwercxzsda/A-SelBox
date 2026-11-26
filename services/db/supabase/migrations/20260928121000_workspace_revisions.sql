-- Workspace revisions: the change tokens the client polls and the triggers that rotate them.

-- Opaque change tokens make polling independent of transaction-table size. Every area has
-- one token for all companies (no company_id); fees and payouts also have one per company.
create table private.workspace_revision_tokens (
    area private.workspace_area not null,
    company_id uuid,
    revision uuid not null default gen_random_uuid(),
    changed_in xid8 not null default pg_current_xact_id(),
    unique nulls not distinct (area, company_id),
    check (company_id is null or private.workspace_area_is_per_company(area))
);

-- Rotate the token of an area for all companies and for each company named, at most once
-- per transaction.
create function private.bump_workspace_revision(p_area text, p_companies uuid[])
returns void language sql set search_path = '' as $$
    insert into private.workspace_revision_tokens (area, company_id)
    select p_area, c.company_id from (
        select null::uuid as company_id
        union
        select company_id from unnest(p_companies) as named(company_id)
    ) as c order by c.company_id
    on conflict (area, company_id) do update
    set revision = excluded.revision, changed_in = excluded.changed_in
    where workspace_revision_tokens.changed_in is distinct from excluded.changed_in;
$$;

-- Every trigger below is deferred: the tiny shared-row write happens at commit, after the
-- publication has finished, and a multi-row publication rotates each token once.

-- For a table that names the company on the row, or has none: the trigger passes the area
-- and, if there is one, the company column. An update that changes nothing is ignored.
create function private.track_workspace_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    if tg_op = 'UPDATE' and new is not distinct from old then return null; end if;
    perform private.bump_workspace_revision(tg_argv[0], case when tg_nargs > 1 then array[
        (coalesce(to_jsonb(new), to_jsonb(old)) ->> tg_argv[1])::uuid
    ] else '{}'::uuid[] end);
    return null;
end;
$$;

-- Archive-only downloads and idempotent preprocessing never touch these capture headers.
create constraint trigger workspace_inventory_revision
after insert or update or delete on private.inventory_daily_captures
deferrable initially deferred for each row
execute function private.track_workspace_revision('inventory');
-- Fee and transaction labels show the company name.
create constraint trigger workspace_company_revision
after insert or delete or update of name on public.companies
deferrable initially deferred for each row
execute function private.track_workspace_revision('fees', 'id');
-- Reused reports do not insert a header and therefore do not invalidate readers.
create constraint trigger workspace_payout_revision
after insert on public.company_payout_reports
deferrable initially deferred for each row
execute function private.track_workspace_revision('payouts', 'company_id');
-- Readiness changes, including a blocked attempt without a report.
create constraint trigger workspace_payout_readiness_revision
after insert or update or delete on private.payout_report_refresh_state
deferrable initially deferred for each row
execute function private.track_workspace_revision('payouts', 'company_id');

create function private.track_source_batch() returns trigger
language plpgsql security definer set search_path = '' as $$
declare area text;
begin
    select case when source = 'FINANCES' then 'finances' else 'references' end
    into strict area from private.source_acquisitions where id = new.acquisition_id;
    perform private.bump_workspace_revision(area, '{}'::uuid[]);
    return null;
end;
$$;
create constraint trigger workspace_source_revision
after insert on private.source_preprocess_batches
deferrable initially deferred for each row execute function private.track_source_batch();

-- An assignment version changes the fees and the visible transactions of the company it
-- names and of the company the version before it named. A campaign, promotion or shipment
-- version also changes the Assignments list.
create function private.track_assignment_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    perform private.bump_workspace_revision('fees', array[new.company_id::uuid, (
        select v.company_id::uuid from public.assignment_versions as v
        where v.key_id = new.key_id and v.version_number = new.version_number - 1
    )]);
    if new.kind <> 'SKU' then
        perform private.bump_workspace_revision('references', '{}'::uuid[]);
    end if;
    return null;
end;
$$;
create constraint trigger workspace_assignment_revision
after insert on public.assignment_versions
deferrable initially deferred for each row
execute function private.track_assignment_revision();

-- A member reads the tokens of the own company where an area has them; everyone else the
-- tokens for all companies. An account without access reads only zeros.
create function private.workspace_revisions(p_areas text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare account public.app_accounts; revisions jsonb;
begin
    select * into account from public.app_accounts as a where a.user_id = auth.uid();
    if not found then raise exception 'Application access required' using errcode = '42501'; end if;
    if p_areas is null or array_ndims(p_areas) > 1
        or cardinality(p_areas) > cardinality(private.workspace_areas())
        or not p_areas <@ private.workspace_areas() then
        raise exception 'Invalid revision areas' using errcode = '22023';
    end if;
    select coalesce(jsonb_object_agg(s.area,
        case when account.access_role = 'unassigned' then '0' else coalesce(r.revision::text,
            '0') end), '{}'::jsonb)
    into revisions
    from (select distinct area from unnest(p_areas) as requested(area)) as s
    left join private.workspace_revision_tokens as r on r.area = s.area
        and r.company_id is not distinct from case
            when private.workspace_area_is_per_company(s.area) and account.access_role = 'member'
                then account.company_id::uuid
        end;
    return jsonb_build_object(
        'account', jsonb_build_object('user_id', account.user_id,
            'access_role', account.access_role, 'company_id', account.company_id),
        'revisions', revisions
    );
end;
$$;

create function public.workspace_revisions(p_areas text[] default private.workspace_areas())
returns jsonb language sql stable security invoker set search_path = '' as $$
    select private.workspace_revisions(p_areas);
$$;

comment on function public.workspace_revisions(text[]) is
'Opaque change tokens of the workspace areas the caller may read.';

-- EGA platform · migration 0007 · Supplier search, shortlists and access requests
--
-- Verified corporates, partners and funders search businesses that chose to appear in supplier
-- search. Results contain only Passport answers the business marked public or for platform
-- members, so each business's own visibility choices decide what can be found and shown.
-- Financial, ownership, contact and compliance details never appear in search.
--
-- The EDIF maturity band appears only for businesses that switched it on.
-- To see more, a searcher sends an access request; only the business can approve it, which
-- creates an ordinary consent grant with an end date that the business can withdraw at any time.
-- Appearing in search is not supplier approval by EGA.

create schema supplier;
grant usage on schema supplier to app_user;

alter table org.organisation add column show_edif_in_search boolean not null default false;
grant update (show_edif_in_search) on org.organisation to app_user;

-- ---------------------------------------------------------------------------
-- Search
-- ---------------------------------------------------------------------------
-- A business's answer to a field, only if the business made it public or visible to platform members.
create or replace function supplier.visible(p_org uuid, p_field text) returns jsonb
language sql stable security definer set search_path = passport, pg_temp as $$
  select value from passport.field_value where org_id = p_org and field_key = p_field and tier in ('public', 'platform')
$$;

create or replace function supplier.as_int(p jsonb) returns int
language sql immutable as $$
  select case when (p #>> '{}') ~ '^\d{1,9}(\.\d+)?$' then round((p #>> '{}')::numeric)::int end
$$;

create or replace function supplier.can_search() returns boolean
language sql stable security definer set search_path = org, app, pg_temp as $$
  select app.is_ega() or exists (
    select 1 from org.organisation v
     where v.id = app.current_org_id() and v.type in ('corporate', 'partner', 'funder') and v.verification_status = 'verified')
$$;

create or replace function supplier.search(
  p_query text,
  p_regions text[],
  p_industry text,
  p_size text,            -- '' | micro (under 10) | small (10 to 50) | medium (51 to 250) | large (over 250)
  p_min_years int,
  p_certification text,
  p_bbbee_max int,        -- 0 for any; otherwise B-BBEE level 1..p_bbbee_max (only for organisations in South Africa)
  p_edif_min int,         -- 0 for any; otherwise the minimum EDIF band, only among businesses that show it
  p_verified_only boolean,
  p_limit int,
  p_offset int
)
returns table (
  id uuid, name text, region_code text, region_name text, industry_code text, industry_name text, country_code text,
  verification_status text, is_demo boolean, town text, description text, products text, categories text,
  certifications text, regions_served text, year_established int, employees int, bbbee_level text,
  edif_band int, edif_band_name text, edif_independent boolean, total bigint
)
language plpgsql stable security definer set search_path = org, passport, edif, config, app, pg_temp as $$
begin
  if not supplier.can_search() then raise exception 'not_allowed' using errcode = '42501'; end if;
  return query
  with base as (
    select o.id, coalesce(o.trading_name, o.legal_name) as name, o.region_code, o.industry_code, o.country_code,
           o.verification_status, o.is_demo, o.show_edif_in_search,
           supplier.visible(o.id, 'company.town') #>> '{}' as town,
           supplier.visible(o.id, 'company.description') #>> '{}' as description,
           supplier.visible(o.id, 'products.summary') #>> '{}' as products,
           supplier.visible(o.id, 'supplier.categories') #>> '{}' as categories,
           supplier.visible(o.id, 'certifications.list') #>> '{}' as certifications,
           supplier.visible(o.id, 'operations.regions_served') #>> '{}' as regions_served,
           supplier.visible(o.id, 'market.markets') #>> '{}' as markets,
           supplier.visible(o.id, 'capabilities.statement') #>> '{}' as capabilities,
           supplier.as_int(supplier.visible(o.id, 'company.year_established')) as year_established,
           supplier.as_int(supplier.visible(o.id, 'company.employees_full_time')) as employees,
           case when o.country_code = 'ZA' then supplier.visible(o.id, 'compliance.bbbee_level') #>> '{}' end as bbbee_level
      from org.organisation o
     where o.type = 'smme' and o.is_discoverable and o.id <> coalesce(app.current_org_id(), '00000000-0000-0000-0000-000000000000'::uuid)
  ), edif as (
    select distinct on (a.org_id) a.org_id, a.overall_score, a.kind = 'independent' as independent, a.framework_id
      from edif.assessment a join base b on b.id = a.org_id and b.show_edif_in_search
     where a.status = 'completed' and a.overall_score is not null
     order by a.org_id, a.completed_at desc
  ), scored as (
    select b.*, floor(e.overall_score)::int as band, e.independent, l.name as band_name
      from base b left join edif e on e.org_id = b.id
      left join edif.level l on l.framework_id = e.framework_id and l.level = floor(e.overall_score)::int
  ), filtered as (
    select s.* from scored s
     where (coalesce(p_query, '') = '' or concat_ws(' ', s.name, s.description, s.products, s.categories, s.certifications, s.markets, s.capabilities, s.town)
              ilike '%' || replace(replace(p_query, '%', ''), '_', '') || '%')
       and (cardinality(coalesce(p_regions, '{}')) = 0 or s.region_code = any (p_regions))
       and (coalesce(p_industry, '') = '' or s.industry_code = p_industry or s.industry_code like p_industry || '.%')
       and (coalesce(p_size, '') = '' or (s.employees is not null and case p_size
             when 'micro' then s.employees < 10 when 'small' then s.employees between 10 and 50
             when 'medium' then s.employees between 51 and 250 when 'large' then s.employees > 250 else true end))
       and (coalesce(p_min_years, 0) = 0 or (s.year_established is not null and extract(year from now())::int - s.year_established >= p_min_years))
       and (coalesce(p_certification, '') = '' or s.certifications ilike '%' || replace(replace(p_certification, '%', ''), '_', '') || '%')
       and (coalesce(p_bbbee_max, 0) = 0 or (s.bbbee_level ~ '^[1-8]$' and s.bbbee_level::int <= p_bbbee_max))
       and (coalesce(p_edif_min, 0) = 0 or (s.band is not null and s.band >= p_edif_min))
       and (not p_verified_only or s.verification_status = 'verified')
  )
  select f.id, f.name, f.region_code, r.name, f.industry_code, i.name, f.country_code::text, f.verification_status, f.is_demo,
         f.town, f.description, f.products, f.categories, f.certifications, f.regions_served, f.year_established, f.employees,
         f.bbbee_level, f.band, f.band_name, f.independent, count(*) over ()
    from filtered f
    left join config.region r on r.code = f.region_code
    left join config.industry i on i.code = f.industry_code
   order by (f.verification_status = 'verified') desc, f.name
   limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0);
end $$;
grant execute on function supplier.visible(uuid, text), supplier.as_int(jsonb), supplier.can_search(),
  supplier.search(text, text[], text, text, int, text, int, int, boolean, int, int) to app_user;

-- ---------------------------------------------------------------------------
-- Shortlists: a searcher's own saved businesses and notes
-- ---------------------------------------------------------------------------
create table supplier.shortlist (
  org_id         uuid not null references org.organisation(id) on delete cascade,
  smme_org_id    uuid not null references org.organisation(id) on delete cascade,
  note           text not null default '' check (length(note) <= 1000),
  created_by     uuid not null references iam."user"(id),
  created_at     timestamptz not null default now(),
  primary key (org_id, smme_org_id)
);
alter table supplier.shortlist enable row level security;
create policy shortlist_own on supplier.shortlist for all using (org_id = app.current_org_id()) with check (org_id = app.current_org_id());
grant select, insert, update, delete on supplier.shortlist to app_user;

-- ---------------------------------------------------------------------------
-- Access requests: asking a business to share more of its Passport
-- ---------------------------------------------------------------------------
create table consent.access_request (
  id                uuid primary key default gen_random_uuid(),
  requester_org_id  uuid not null references org.organisation(id) on delete cascade,
  smme_org_id       uuid not null references org.organisation(id) on delete cascade,
  tiers             text[] not null check (tiers <@ array['shared', 'confidential']::text[] and cardinality(tiers) > 0),
  purpose           text not null check (length(purpose) between 10 and 1000),
  duration_days     int not null check (duration_days between 7 and 365),
  status            text not null default 'requested' check (status in ('requested', 'approved', 'declined', 'withdrawn')),
  response_note     text not null default '',
  grant_id          uuid references consent."grant"(id),
  requested_by      uuid not null references iam."user"(id),
  decided_by        uuid references iam."user"(id),
  created_at        timestamptz not null default now(),
  decided_at        timestamptz,
  check (requester_org_id <> smme_org_id),
  check (status <> 'approved' or grant_id is not null)
);
create unique index access_request_open on consent.access_request (requester_org_id, smme_org_id) where status = 'requested';
alter table consent.access_request enable row level security;
create policy access_request_read on consent.access_request for select using (
  requester_org_id = app.current_org_id() or smme_org_id = app.current_org_id() or app.is_ega());
create policy access_request_insert on consent.access_request for insert with check (
  requester_org_id = app.current_org_id() and requested_by = app.current_user_id() and supplier.can_search());
create policy access_request_update on consent.access_request for update using (
  requester_org_id = app.current_org_id() or smme_org_id = app.current_org_id());
grant select, insert on consent.access_request to app_user;
grant update (status, response_note, grant_id, decided_by, decided_at) on consent.access_request to app_user;

-- The business decides; the requester may only withdraw its own open request. Decisions are final.
create or replace function consent.access_request_rules() returns trigger
language plpgsql as $$
begin
  if old.status <> 'requested' then raise exception 'request_closed' using errcode = '23514'; end if;
  if new.status in ('approved', 'declined') and old.smme_org_id <> app.current_org_id() then
    raise exception 'only_business_decides' using errcode = '42501';
  end if;
  if new.status = 'withdrawn' and old.requester_org_id <> app.current_org_id() then
    raise exception 'only_requester_withdraws' using errcode = '42501';
  end if;
  if new.status <> 'requested' then new.decided_at := now(); new.decided_by := app.current_user_id(); end if;
  return new;
end $$;
create trigger access_request_rules before update on consent.access_request for each row execute function consent.access_request_rules();

-- Searchers can see the name of a business that is in search or that they asked for access.
drop policy organisation_read on org.organisation;
create policy organisation_read on org.organisation for select using (
  id = app.current_org_id()
  or app.is_ega()
  or created_by = app.current_user_id()
  or exists (select 1 from org.membership m where m.org_id = org.organisation.id and m.user_id = app.current_user_id())
  or cardinality(passport.viewer_tiers(org.organisation.id)) > 0
  or (app.current_org_id() is not null and opp.has_listing(org.organisation.id))
  or exists (select 1 from apply.application a where a.org_id = org.organisation.id and a.status <> 'draft' and apply.is_provider(a.opportunity_id))
  or exists (select 1 from prog.beneficiary b where b.org_id = org.organisation.id and prog.can_see_beneficiary(b.id))
  or exists (select 1 from consent.access_request r where r.requester_org_id = org.organisation.id and r.smme_org_id = app.current_org_id())
);

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into iam.permission (key, description, org_types) values
  ('suppliers.search', 'Search businesses that appear in supplier search, keep a shortlist and ask them to share more', array['corporate', 'partner', 'funder', 'ega']);
insert into iam.role_permission (role_id, permission_key)
select r.id, 'suppliers.search' from iam.role r
 where r.org_id is null and r.key in ('corporate.admin', 'corporate.programme_manager', 'corporate.buyer', 'corporate.reviewer',
   'partner.admin', 'partner.practitioner', 'funder.admin', 'funder.officer', 'ega.super_admin', 'ega.platform_admin', 'ega.operations')
on conflict do nothing;

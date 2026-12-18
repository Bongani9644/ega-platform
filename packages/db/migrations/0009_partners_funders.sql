-- EGA platform · migration 0009 · Development partner and funding portals (brief sections 7 and 8)
--
-- Partners publish a service profile; businesses ask a partner for support, or EGA refers a
-- business to a partner, which the business must accept. When the partner accepts, the business's
-- agreement becomes a consent grant for that engagement only, ended when the engagement ends.
-- Partners record sessions and progress reports; businesses review completed engagements.
--
-- Funders publish a funding profile and funding opportunities. Each funding application keeps
-- requested, approved and paid-out amounts apart; payments are recorded tranche by tranche.
-- Funding decisions are the funder's alone; the platform never suggests or records approvals for them.

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------
create schema engage;
create schema funding;
grant usage on schema engage, funding to app_user;

create table engage.partner_profile (
  org_id           uuid primary key references org.organisation(id) on delete cascade,
  kinds            text[] not null default '{}' check (kinds <@ array['incubator', 'accelerator', 'business_adviser', 'training_provider', 'mentor',
                     'professional_services', 'industry_association', 'technology_partner']::text[]),
  services         text[] not null default '{}',     -- intervention library keys
  regions          text[] not null default '{}',
  specialisations  text not null default '' check (length(specialisations) <= 1000),
  description      text not null default '' check (length(description) <= 3000),
  fees             text not null default '' check (length(fees) <= 500),
  accepting        boolean not null default true,
  updated_at       timestamptz not null default now()
);

create table funding.funder_profile (
  org_id               uuid primary key references org.organisation(id) on delete cascade,
  funding_types        text[] not null default '{}' check (funding_types <@ array['grant', 'loan', 'working_capital', 'development_finance', 'equity',
                         'angel', 'venture_capital', 'industry_specific', 'government']::text[]),
  min_amount           numeric(14, 2) check (min_amount >= 0),
  max_amount           numeric(14, 2) check (max_amount >= 0),
  sectors              text[] not null default '{}',
  regions              text[] not null default '{}',
  description          text not null default '' check (length(description) <= 3000),
  readiness_guidance   text not null default '' check (length(readiness_guidance) <= 6000),
  updated_at           timestamptz not null default now(),
  check (min_amount is null or max_amount is null or max_amount >= min_amount)
);

alter table engage.partner_profile enable row level security;
alter table funding.funder_profile enable row level security;
create policy partner_profile_own on engage.partner_profile for all using (org_id = app.current_org_id()) with check (org_id = app.current_org_id());
create policy funder_profile_own on funding.funder_profile for all using (org_id = app.current_org_id()) with check (org_id = app.current_org_id());
grant select, insert, update on engage.partner_profile, funding.funder_profile to app_user;

-- ---------------------------------------------------------------------------
-- Engagements between a business and a development partner
-- ---------------------------------------------------------------------------
create table engage.engagement (
  id                uuid primary key default gen_random_uuid(),
  partner_org_id    uuid not null references org.organisation(id),
  smme_org_id       uuid not null references org.organisation(id),
  origin            text not null check (origin in ('business_request', 'ega_referral')),
  referred_by_org   uuid references org.organisation(id),
  services          text[] not null default '{}',
  message           text not null check (length(message) between 10 and 2000),
  status            text not null check (status in ('proposed', 'requested', 'active', 'declined', 'completed', 'cancelled')),
  smme_consent_at   timestamptz,
  share_tiers       text[] not null default array['platform', 'shared'] check (share_tiers <@ array['platform', 'shared', 'confidential']::text[]),
  grant_id          uuid references consent."grant"(id),
  response          text not null default '',
  closed_reason     text not null default '',
  created_by        uuid not null references iam."user"(id),
  created_at        timestamptz not null default now(),
  accepted_at       timestamptz,
  closed_at         timestamptz,
  check (status in ('proposed', 'cancelled') or smme_consent_at is not null),
  check (status <> 'active' or grant_id is not null),
  check (partner_org_id <> smme_org_id)
);
create unique index engagement_open on engage.engagement (partner_org_id, smme_org_id) where status in ('proposed', 'requested', 'active');

create or replace function engage.can_see(p_engagement uuid) returns boolean
language sql stable security definer set search_path = engage, app, pg_temp as $$
  select exists (select 1 from engage.engagement e where e.id = p_engagement and (
    e.smme_org_id = app.current_org_id() or app.is_ega()
    or (e.partner_org_id = app.current_org_id() and e.status <> 'proposed')))
$$;
create or replace function engage.is_active_partner(p_engagement uuid) returns boolean
language sql stable security definer set search_path = engage, app, pg_temp as $$
  select exists (select 1 from engage.engagement e where e.id = p_engagement and e.status = 'active' and e.partner_org_id = app.current_org_id())
$$;
grant execute on function engage.can_see(uuid), engage.is_active_partner(uuid) to app_user;

-- Who may move an engagement where:
--   proposed  -> requested (the business accepts an EGA referral, agreeing to share) | cancelled (business declines, or EGA withdraws)
--   requested -> active (the partner accepts) | declined (the partner declines) | cancelled (the business withdraws)
--   active    -> completed | cancelled (either side, with a reason)
create or replace function engage.engagement_rules() returns trigger
language plpgsql security definer set search_path = engage, consent, app, pg_temp as $$
declare
  v_org uuid := app.current_org_id();
begin
  if tg_op = 'INSERT' then
    if new.origin = 'business_request' and (new.smme_org_id <> v_org or new.status <> 'requested') then raise exception 'not_allowed' using errcode = '42501'; end if;
    if new.origin = 'ega_referral' and (not app.is_ega() or new.status <> 'proposed') then raise exception 'not_allowed' using errcode = '42501'; end if;
    return new;
  end if;
  if old.status = new.status then
    if old.status in ('declined', 'completed', 'cancelled') then raise exception 'engagement_closed' using errcode = '23514'; end if;
    return new;
  end if;
  if not (
       (old.status = 'proposed' and new.status = 'requested' and v_org = old.smme_org_id)
    or (old.status = 'proposed' and new.status = 'cancelled' and (v_org = old.smme_org_id or app.is_ega()))
    or (old.status = 'requested' and new.status in ('active', 'declined') and v_org = old.partner_org_id)
    or (old.status = 'requested' and new.status = 'cancelled' and v_org = old.smme_org_id)
    or (old.status = 'active' and new.status in ('completed', 'cancelled') and v_org in (old.smme_org_id, old.partner_org_id))) then
    raise exception 'invalid_transition' using errcode = '23514';
  end if;
  if new.status = 'requested' and old.status = 'proposed' then new.smme_consent_at := now(); end if;
  if new.status = 'active' then
    -- The business agreed when it asked (or accepted the referral); its grant covers this engagement only.
    insert into consent."grant" (grantor_org_id, recipient_org_id, tiers, purpose, lawful_basis, source_type, source_id, created_by)
    values (old.smme_org_id, old.partner_org_id, old.share_tiers, 'Support engagement', 'consent', 'engagement', old.id, app.current_user_id())
    returning id into new.grant_id;
    new.accepted_at := now();
  end if;
  if new.status in ('declined', 'completed', 'cancelled') then
    new.closed_at := now();
    if old.grant_id is not null then update consent."grant" set revoked_at = now() where id = old.grant_id and revoked_at is null; end if;
  end if;
  return new;
end $$;
create trigger engagement_rules before insert or update on engage.engagement for each row execute function engage.engagement_rules();

create table engage.session (
  id                uuid primary key default gen_random_uuid(),
  engagement_id     uuid not null references engage.engagement(id) on delete cascade,
  intervention_key  text not null references edif.intervention(key),
  session_type      text not null check (session_type in ('advisory', 'training', 'mentoring', 'implementation', 'other')),
  delivered_on      date not null,
  hours             numeric(6, 2) not null default 0 check (hours >= 0 and hours <= 1000),
  description       text not null check (length(description) between 3 and 3000),
  plan_item_id      uuid references edif.plan_item(id) on delete set null,
  recorded_by       uuid not null references iam."user"(id),
  created_at        timestamptz not null default now()
);

create table engage.progress_report (
  id             uuid primary key default gen_random_uuid(),
  engagement_id  uuid not null references engage.engagement(id) on delete cascade,
  period_label   text not null check (length(period_label) between 2 and 60),
  progress       text not null check (length(progress) between 10 and 4000),
  next_steps     text not null default '' check (length(next_steps) <= 2000),
  concerns       text not null default '' check (length(concerns) <= 2000),
  created_by     uuid not null references iam."user"(id),
  created_at     timestamptz not null default now()
);

-- A business's review of a completed engagement; the partner may respond once.
create table engage.review (
  engagement_id     uuid primary key references engage.engagement(id) on delete cascade,
  rating            int not null check (rating between 1 and 5),
  comment           text not null default '' check (length(comment) <= 2000),
  partner_response  text not null default '' check (length(partner_response) <= 2000),
  created_by        uuid not null references iam."user"(id),
  created_at        timestamptz not null default now()
);

alter table engage.engagement enable row level security;
alter table engage.session enable row level security;
alter table engage.progress_report enable row level security;
alter table engage.review enable row level security;
-- Row columns, not engage.can_see(): a definer function cannot see a row inserted in the same statement.
create policy engagement_read on engage.engagement for select using (
  smme_org_id = app.current_org_id() or app.is_ega() or (partner_org_id = app.current_org_id() and status <> 'proposed'));
create policy engagement_insert on engage.engagement for insert with check (smme_org_id = app.current_org_id() or app.is_ega());
create policy engagement_update on engage.engagement for update using (
  smme_org_id = app.current_org_id() or app.is_ega() or (partner_org_id = app.current_org_id() and status <> 'proposed'));
create policy session_read on engage.session for select using (engage.can_see(engagement_id));
create policy session_write on engage.session for insert with check (engage.is_active_partner(engagement_id));
create policy session_delete on engage.session for delete using (engage.is_active_partner(engagement_id));
create policy report_read on engage.progress_report for select using (engage.can_see(engagement_id));
create policy report_write on engage.progress_report for insert with check (engage.is_active_partner(engagement_id));
create policy review_read on engage.review for select using (engage.can_see(engagement_id));
create policy review_write on engage.review for insert with check (
  exists (select 1 from engage.engagement e where e.id = engagement_id and e.smme_org_id = app.current_org_id() and e.status = 'completed'));
create policy review_respond on engage.review for update using (
  exists (select 1 from engage.engagement e where e.id = engagement_id and e.partner_org_id = app.current_org_id()));
grant select, insert, update on engage.engagement to app_user;
grant select, insert, delete on engage.session to app_user;
grant select, insert on engage.progress_report, engage.review to app_user;
grant update (partner_response) on engage.review to app_user;

-- Directory of verified partners and funders with a profile, for any signed-in workspace.
create or replace function engage.directory(p_kind text, p_service text, p_region text, p_query text)
returns table (id uuid, name text, type text, region_code text, kinds text[], services text[], regions text[], specialisations text,
  description text, fees text, accepting boolean, funding_types text[], min_amount numeric, max_amount numeric, sectors text[],
  readiness_guidance text, is_demo boolean, reviews int, rating numeric)
language sql stable security definer set search_path = engage, funding, org, app, pg_temp as $$
  select o.id, coalesce(o.trading_name, o.legal_name), o.type, o.region_code,
         p.kinds, p.services, coalesce(p.regions, f.regions), p.specialisations, coalesce(p.description, f.description), p.fees, p.accepting,
         f.funding_types, f.min_amount, f.max_amount, f.sectors, f.readiness_guidance, o.is_demo,
         r.n, case when r.n >= 3 then r.avg end
    from org.organisation o
    left join engage.partner_profile p on p.org_id = o.id and o.type = 'partner'
    left join funding.funder_profile f on f.org_id = o.id and o.type = 'funder'
    left join lateral (select count(*)::int as n, round(avg(v.rating), 1) as avg from engage.review v join engage.engagement e on e.id = v.engagement_id
                        where e.partner_org_id = o.id) r on true
   where app.current_org_id() is not null and o.verification_status = 'verified'
     and ((o.type = 'partner' and p.org_id is not null) or (o.type = 'funder' and f.org_id is not null))
     and (coalesce(p_kind, '') = '' or (p_kind = 'funder' and o.type = 'funder') or (p_kind = 'partner' and o.type = 'partner') or p_kind = any (p.kinds) or p_kind = any (f.funding_types))
     and (coalesce(p_service, '') = '' or p_service = any (p.services))
     and (coalesce(p_region, '') = '' or p_region = any (coalesce(p.regions, f.regions)) or cardinality(coalesce(p.regions, f.regions)) = 0)
     and (coalesce(p_query, '') = '' or concat_ws(' ', o.legal_name, o.trading_name, p.specialisations, p.description, f.description) ilike '%' || replace(replace(p_query, '%', ''), '_', '') || '%')
   order by o.is_demo, 2
   limit 200
$$;

grant execute on function engage.directory(text, text, text, text) to app_user;

-- Development plan actions a business named this partner for, while the engagement is active.
create or replace function engage.plan_actions(p_engagement uuid)
returns table (id uuid, action text, gap text, status text, target_date date, progress_note text)
language sql stable security definer set search_path = engage, edif, app, pg_temp as $$
  select i.id, i.action, i.gap, i.status, i.target_date, i.progress_note
    from engage.engagement e join edif.plan p on p.org_id = e.smme_org_id join edif.plan_item i on i.plan_id = p.id
   where e.id = p_engagement and engage.can_see(e.id) and i.provider_org_id = e.partner_org_id and i.status <> 'dropped'
   order by i.position, i.created_at
$$;
grant execute on function engage.plan_actions(uuid) to app_user;

-- Names on either side of an engagement are visible to the other side.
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
  or exists (select 1 from engage.engagement e where engage.can_see(e.id) and org.organisation.id in (e.partner_org_id, e.smme_org_id))
);

-- ---------------------------------------------------------------------------
-- Funding: requested, approved and paid out, kept apart
-- ---------------------------------------------------------------------------
alter table apply.application add column requested_amount numeric(14, 2) check (requested_amount >= 0);
grant update (requested_amount) on apply.application to app_user;

create table funding.decision (
  application_id   uuid primary key references apply.application(id) on delete cascade,
  approved_amount  numeric(14, 2) not null check (approved_amount >= 0),
  decided_on       date not null,
  conditions       text not null default '' check (length(conditions) <= 2000),
  recorded_by      uuid not null references iam."user"(id),
  recorded_at      timestamptz not null default now()
);

create table funding.disbursement (
  id              uuid primary key default gen_random_uuid(),
  application_id  uuid not null references apply.application(id) on delete cascade,
  amount          numeric(14, 2) not null check (amount > 0),
  paid_on         date not null,
  reference       text not null default '' check (length(reference) <= 120),
  recorded_by     uuid not null references iam."user"(id),
  recorded_at     timestamptz not null default now()
);

-- Suggestions to a business that it apply for a funding opportunity, from EGA or a partner it works with.
create table funding.referral (
  id               uuid primary key default gen_random_uuid(),
  opportunity_id   uuid not null references opp.opportunity(id) on delete cascade,
  smme_org_id      uuid not null references org.organisation(id) on delete cascade,
  referred_by_org  uuid not null references org.organisation(id),
  note             text not null default '' check (length(note) <= 1000),
  created_by       uuid not null references iam."user"(id),
  created_at       timestamptz not null default now(),
  unique (opportunity_id, smme_org_id, referred_by_org)
);

-- An approval only for a successful application; payments only after an approval and never above it.
create or replace function funding.decision_rules() returns trigger
language plpgsql security definer set search_path = funding, apply, opp, app, pg_temp as $$
begin
  if not exists (select 1 from apply.application a join opp.opportunity o on o.id = a.opportunity_id
                  where a.id = new.application_id and a.status = 'successful' and o.kind = 'funding' and o.org_id = app.current_org_id()) then
    raise exception 'not_approved_application' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger decision_rules before insert or update on funding.decision for each row execute function funding.decision_rules();

create or replace function funding.disbursement_rules() returns trigger
language plpgsql security definer set search_path = funding, apply, opp, app, pg_temp as $$
declare
  v_approved numeric;
  v_paid numeric;
begin
  select d.approved_amount into v_approved from funding.decision d join apply.application a on a.id = d.application_id
    join opp.opportunity o on o.id = a.opportunity_id where d.application_id = new.application_id and o.org_id = app.current_org_id();
  if v_approved is null then raise exception 'no_approval' using errcode = '23514'; end if;
  select coalesce(sum(amount), 0) into v_paid from funding.disbursement where application_id = new.application_id;
  if v_paid + new.amount > v_approved then raise exception 'over_approved' using errcode = '23514'; end if;
  return new;
end $$;
create trigger disbursement_rules before insert on funding.disbursement for each row execute function funding.disbursement_rules();

create or replace function funding.can_see_application(p_application uuid) returns boolean
language sql stable security definer set search_path = apply, app, pg_temp as $$
  select exists (select 1 from apply.application a where a.id = p_application and (
    a.org_id = app.current_org_id() or app.is_ega() or (a.status <> 'draft' and apply.is_provider(a.opportunity_id))))
$$;
grant execute on function funding.can_see_application(uuid) to app_user;

alter table funding.decision enable row level security;
alter table funding.disbursement enable row level security;
alter table funding.referral enable row level security;
create policy decision_read on funding.decision for select using (funding.can_see_application(application_id));
create policy decision_write on funding.decision for all using (
  exists (select 1 from apply.application a where a.id = application_id and apply.is_provider(a.opportunity_id)))
  with check (exists (select 1 from apply.application a where a.id = application_id and apply.is_provider(a.opportunity_id)));
create policy disbursement_read on funding.disbursement for select using (funding.can_see_application(application_id));
create policy disbursement_write on funding.disbursement for insert with check (
  exists (select 1 from apply.application a where a.id = application_id and apply.is_provider(a.opportunity_id)));
create policy referral_read on funding.referral for select using (
  smme_org_id = app.current_org_id() or referred_by_org = app.current_org_id() or app.is_ega() or apply.is_provider(opportunity_id));
create policy referral_insert on funding.referral for insert with check (
  referred_by_org = app.current_org_id() and (app.is_ega()
    or exists (select 1 from engage.engagement e where e.smme_org_id = funding.referral.smme_org_id and e.partner_org_id = app.current_org_id() and e.status = 'active')));
grant select, insert, update on funding.decision to app_user;
grant select, insert on funding.disbursement, funding.referral to app_user;

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into iam.permission (key, description, org_types) values
  ('partner.profile.manage', 'Edit the partner service profile', array['partner']),
  ('engagements.manage',     'Accept or decline support requests, record sessions and progress reports', array['partner']),
  ('support.request',        'Ask development partners for support and answer referrals', array['smme']),
  ('engagements.refer',      'Refer businesses to development partners', array['ega']),
  ('funder.profile.manage',  'Edit the funding profile', array['funder']),
  ('funding.record',         'Record funding approvals and payments for your funding opportunities', array['funder']),
  ('funding.refer',          'Suggest funding opportunities to businesses you work with', array['partner', 'ega']);
insert into iam.role_permission (role_id, permission_key)
select r.id, m.perm from iam.role r
  join (values
    ('partner.admin', 'partner.profile.manage'), ('partner.admin', 'engagements.manage'), ('partner.admin', 'funding.refer'),
    ('partner.practitioner', 'engagements.manage'), ('partner.practitioner', 'funding.refer'),
    ('smme.owner', 'support.request'),
    ('funder.admin', 'funder.profile.manage'), ('funder.admin', 'funding.record'),
    ('funder.officer', 'funding.record'),
    ('ega.super_admin', 'engagements.refer'), ('ega.super_admin', 'funding.refer'),
    ('ega.operations', 'engagements.refer'), ('ega.operations', 'funding.refer'),
    ('ega.platform_admin', 'engagements.refer')
  ) as m(role_key, perm) on m.role_key = r.key and r.org_id is null
on conflict do nothing;

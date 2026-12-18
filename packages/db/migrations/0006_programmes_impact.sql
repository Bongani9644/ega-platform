-- EGA platform · migration 0006 · Programmes, delivery and impact measurement
--
-- Corporates and funders run enterprise and supplier development programmes. Businesses join
-- through a successful application to the programme's recruitment opportunity, so every
-- beneficiary has already agreed what it shares with the programme owner.
--
-- Measurement follows EGA-EDIF section 9:
--   outputs           what was delivered        (prog.delivery: sessions, hours, interventions)
--   outcomes          what changed              (prog.indicator_report, EDIF scores, certifications)
--   long-term impact  sustainable change        (prog.indicator_report over time, prog.result: contracts, funding)
--   evidence quality  how reliable it is        (self_reported, documented, independently_verified, estimated)
-- Programme effectiveness reviews follow EGA-EDIF section 8 (ten evaluation dimensions).
-- Development partners see only the beneficiaries they are assigned to.

create schema prog;
grant usage on schema prog to app_user;

-- ---------------------------------------------------------------------------
-- Reference data
-- ---------------------------------------------------------------------------
create table prog.indicator (
  key          text primary key,
  name         text not null,
  unit         text not null check (unit in ('money', 'count', 'yes_no')),
  description  text not null,
  higher_is_better boolean not null default true,
  position     int not null
);
insert into prog.indicator (key, name, unit, description, position) values
  ('revenue',          'Revenue',                    'money', 'Income for the reporting period, in rand.', 1),
  ('jobs',             'People employed',            'count', 'Full-time and part-time employees at the end of the period, counting part-time as one each.', 2),
  ('customers',        'Active customers',           'count', 'Customers who bought in the reporting period.', 3),
  ('contracts',        'Contracts held',             'count', 'Contracts or purchase orders with large buyers in place at the end of the period.', 4),
  ('certifications',   'Certifications held',        'count', 'Quality, safety or industry certifications held at the end of the period.', 5),
  ('digital_systems',  'Digital systems in use',     'count', 'Business systems in regular use, such as accounting, stock, sales or online ordering.', 6);

create table prog.review_dimension (
  key       text primary key,
  name      text not null,
  guidance  text not null,
  position  int not null
);
-- EGA-EDIF section 8, "Corporate Programme Assessment".
insert into prog.review_dimension (key, name, guidance, position) values
  ('relevance',      'Relevance of programme objectives',               'Do the objectives respond to real needs of the target businesses and the sponsor''s value chain?', 1),
  ('selection',      'Quality of beneficiary selection',                'Were selection criteria clear, fair and applied consistently, with reasons recorded?', 2),
  ('alignment',      'Alignment between interventions and business needs', 'Were interventions chosen from assessed needs rather than what happened to be available?', 3),
  ('capability',     'Practical support and capability development',    'Did support build lasting capability, not only deliver activities?', 4),
  ('market_access',  'Access to procurement and markets',               'Did beneficiaries gain real access to buyers, contracts or new markets?', 5),
  ('digital',        'Technology and digital enablement',               'Did the programme help beneficiaries adopt and use appropriate technology?', 6),
  ('mentorship',     'Mentorship and professional support',             'Was mentorship and professional support available, suitable and used?', 7),
  ('sustainability', 'Programme completion and sustainability',         'Did beneficiaries complete the programme, and are the gains likely to last?', 8),
  ('measurement',    'Measurement of business outcomes',                'Were outcomes measured from a baseline, with evidence, and without overstating attribution?', 9),
  ('reporting',      'Transparency and quality of reporting',           'Is reporting clear, timely and honest about evidence quality and limitations?', 10);

-- ---------------------------------------------------------------------------
-- Programmes
-- ---------------------------------------------------------------------------
create table prog.programme (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references org.organisation(id) on delete cascade,
  title               text not null check (length(title) between 5 and 160),
  category            text not null check (category in ('supplier_development', 'enterprise_development', 'incubation', 'acceleration', 'funding')),
  objectives          text not null default '',
  starts_on           date,
  ends_on             date,
  places              int check (places > 0),
  support_value       text not null default '',
  intervention_keys   text[] not null default '{}',
  indicator_keys      text[] not null default '{}',
  reporting_frequency text not null default 'quarterly' check (reporting_frequency in ('monthly', 'quarterly', 'biannual', 'annual')),
  edif_rounds         text[] not null default array['baseline', 'progress', 'completion'],
  opportunity_id      uuid unique references opp.opportunity(id),
  status              text not null default 'draft' check (status in ('draft', 'active', 'completed', 'cancelled')),
  created_by          uuid not null references iam."user"(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on > starts_on)
);
create trigger programme_touch before update on prog.programme for each row execute function app.touch_updated_at();

create table prog.beneficiary (
  id              uuid primary key default gen_random_uuid(),
  programme_id    uuid not null references prog.programme(id) on delete cascade,
  org_id          uuid not null references org.organisation(id),
  application_id  uuid unique references apply.application(id),
  status          text not null default 'active' check (status in ('active', 'completed', 'exited')),
  joined_at       timestamptz not null default now(),
  ended_at        timestamptz,
  end_reason      text,
  unique (programme_id, org_id),
  check (status = 'active' or length(coalesce(end_reason, '')) >= 3)
);

create table prog.partner_assignment (
  id               uuid primary key default gen_random_uuid(),
  programme_id     uuid not null references prog.programme(id) on delete cascade,
  partner_org_id   uuid not null references org.organisation(id),
  beneficiary_id   uuid not null references prog.beneficiary(id) on delete cascade,
  role             text not null default 'Advisor' check (length(role) between 2 and 80),
  created_at       timestamptz not null default now(),
  unique (beneficiary_id, partner_org_id)
);

create table prog.milestone (
  id            uuid primary key default gen_random_uuid(),
  programme_id  uuid not null references prog.programme(id) on delete cascade,
  title         text not null check (length(title) between 3 and 200),
  description   text not null default '',
  due_on        date,
  position      int not null default 0
);

create table prog.milestone_progress (
  milestone_id    uuid not null references prog.milestone(id) on delete cascade,
  beneficiary_id  uuid not null references prog.beneficiary(id) on delete cascade,
  status          text not null check (status in ('pending', 'done', 'missed', 'not_applicable')),
  note            text not null default '',
  updated_by      uuid not null references iam."user"(id),
  updated_by_org  uuid not null references org.organisation(id),
  updated_at      timestamptz not null default now(),
  primary key (milestone_id, beneficiary_id)
);

-- Outputs: support delivered to a beneficiary.
create table prog.delivery (
  id                uuid primary key default gen_random_uuid(),
  programme_id      uuid not null references prog.programme(id) on delete cascade,
  beneficiary_id    uuid not null references prog.beneficiary(id) on delete cascade,
  intervention_key  text not null references edif.intervention(key),
  delivered_on      date not null,
  hours             numeric(6, 2) not null default 0 check (hours >= 0 and hours <= 1000),
  description       text not null check (length(description) between 3 and 2000),
  delivered_by_org  uuid not null references org.organisation(id),
  recorded_by       uuid not null references iam."user"(id),
  created_at        timestamptz not null default now()
);

-- Outcomes and long-term impact: indicator values per beneficiary and period.
create table prog.indicator_report (
  id               uuid primary key default gen_random_uuid(),
  programme_id     uuid not null references prog.programme(id) on delete cascade,
  beneficiary_id   uuid not null references prog.beneficiary(id) on delete cascade,
  indicator_key    text not null references prog.indicator(key),
  period           text not null check (period ~ '^(baseline|\d{4}-(Q[1-4]|H[12]|M(0[1-9]|1[0-2])|FY))$'),
  value            numeric(16, 2) not null check (value >= 0),
  evidence_quality text not null check (evidence_quality in ('self_reported', 'documented', 'independently_verified', 'estimated')),
  document_id      uuid references doc.document(id),
  note             text not null default '',
  reported_by      uuid not null references iam."user"(id),
  reported_by_org  uuid not null references org.organisation(id),
  verified_by_org  uuid references org.organisation(id),
  reported_at      timestamptz not null default now(),
  unique (beneficiary_id, indicator_key, period),
  check (evidence_quality <> 'independently_verified' or verified_by_org is not null)
);

-- Funding and contracts facilitated. Approved and disbursed funding are recorded separately.
create table prog.result (
  id               uuid primary key default gen_random_uuid(),
  programme_id     uuid not null references prog.programme(id) on delete cascade,
  beneficiary_id   uuid not null references prog.beneficiary(id) on delete cascade,
  kind             text not null check (kind in ('funding_applied', 'funding_approved', 'funding_disbursed', 'contract_opportunity', 'contract_awarded', 'certification_obtained')),
  amount           numeric(16, 2) check (amount >= 0),
  occurred_on      date not null,
  description      text not null check (length(description) between 3 and 1000),
  counterparty     text not null default '',
  evidence_quality text not null check (evidence_quality in ('self_reported', 'documented', 'independently_verified', 'estimated')),
  document_id      uuid references doc.document(id),
  recorded_by      uuid not null references iam."user"(id),
  recorded_by_org  uuid not null references org.organisation(id),
  verified_by_org  uuid references org.organisation(id),
  created_at       timestamptz not null default now(),
  check (evidence_quality <> 'independently_verified' or verified_by_org is not null)
);

-- Section 8: programme effectiveness reviews, carried out by EGA.
create table prog.review (
  id            uuid primary key default gen_random_uuid(),
  programme_id  uuid not null references prog.programme(id) on delete cascade,
  reviewer_org  uuid not null references org.organisation(id),
  status        text not null default 'in_progress' check (status in ('in_progress', 'completed')),
  summary       text not null default '',
  limitations   text not null default '',
  overall_score numeric(3, 2),
  started_by    uuid not null references iam."user"(id),
  completed_at  timestamptz,
  created_at    timestamptz not null default now()
);
create table prog.review_score (
  review_id      uuid not null references prog.review(id) on delete cascade,
  dimension_key  text not null references prog.review_dimension(key),
  score          int not null check (score between 1 and 5),
  design         text not null default '',
  implementation text not null default '',
  experience     text not null default '',
  outputs        text not null default '',
  outcomes       text not null default '',
  primary key (review_id, dimension_key)
);

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
create or replace function prog.is_owner(p_programme uuid) returns boolean
language sql stable security definer set search_path = prog, app, pg_temp as $$
  select exists (select 1 from prog.programme where id = p_programme and org_id = app.current_org_id())
$$;
create or replace function prog.can_see_beneficiary(p_beneficiary uuid) returns boolean
language sql stable security definer set search_path = prog, app, pg_temp as $$
  select exists (
    select 1 from prog.beneficiary b join prog.programme p on p.id = b.programme_id
     where b.id = p_beneficiary and (
       p.org_id = app.current_org_id() or b.org_id = app.current_org_id() or app.is_ega()
       or exists (select 1 from prog.partner_assignment a where a.beneficiary_id = b.id and a.partner_org_id = app.current_org_id())))
$$;
create or replace function prog.can_see_programme(p_programme uuid) returns boolean
language sql stable security definer set search_path = prog, app, pg_temp as $$
  select exists (select 1 from prog.programme p where p.id = p_programme and (
    p.org_id = app.current_org_id() or app.is_ega()
    or exists (select 1 from prog.beneficiary b where b.programme_id = p.id and b.org_id = app.current_org_id())
    or exists (select 1 from prog.partner_assignment a where a.programme_id = p.id and a.partner_org_id = app.current_org_id())))
$$;
-- The programme owner or a partner assigned to the beneficiary may record delivery and progress.
create or replace function prog.can_work_with(p_beneficiary uuid) returns boolean
language sql stable security definer set search_path = prog, app, pg_temp as $$
  select exists (
    select 1 from prog.beneficiary b join prog.programme p on p.id = b.programme_id
     where b.id = p_beneficiary and p.status = 'active' and (
       p.org_id = app.current_org_id()
       or exists (select 1 from prog.partner_assignment a where a.beneficiary_id = b.id and a.partner_org_id = app.current_org_id())))
$$;
grant execute on function prog.is_owner(uuid), prog.can_see_beneficiary(uuid), prog.can_see_programme(uuid), prog.can_work_with(uuid) to app_user;

alter table prog.programme enable row level security;
alter table prog.beneficiary enable row level security;
alter table prog.partner_assignment enable row level security;
alter table prog.milestone enable row level security;
alter table prog.milestone_progress enable row level security;
alter table prog.delivery enable row level security;
alter table prog.indicator_report enable row level security;
alter table prog.result enable row level security;
alter table prog.review enable row level security;
alter table prog.review_score enable row level security;

create policy programme_read on prog.programme for select using (org_id = app.current_org_id() or prog.can_see_programme(id));
create policy programme_write on prog.programme for all using (org_id = app.current_org_id()) with check (org_id = app.current_org_id());
create policy beneficiary_read on prog.beneficiary for select using (prog.can_see_beneficiary(id));
create policy beneficiary_write on prog.beneficiary for all using (prog.is_owner(programme_id)) with check (prog.is_owner(programme_id));
create policy assignment_read on prog.partner_assignment for select using (prog.is_owner(programme_id) or partner_org_id = app.current_org_id() or app.is_ega() or prog.can_see_beneficiary(beneficiary_id));
create policy assignment_write on prog.partner_assignment for all using (prog.is_owner(programme_id)) with check (prog.is_owner(programme_id));
create policy milestone_read on prog.milestone for select using (prog.can_see_programme(programme_id));
create policy milestone_write on prog.milestone for all using (prog.is_owner(programme_id)) with check (prog.is_owner(programme_id));
create policy progress_read on prog.milestone_progress for select using (prog.can_see_beneficiary(beneficiary_id));
create policy progress_write on prog.milestone_progress for all using (prog.can_work_with(beneficiary_id)) with check (prog.can_work_with(beneficiary_id) and updated_by_org = app.current_org_id());
create policy delivery_read on prog.delivery for select using (prog.can_see_beneficiary(beneficiary_id));
create policy delivery_write on prog.delivery for insert with check (prog.can_work_with(beneficiary_id) and delivered_by_org = app.current_org_id());
create policy delivery_delete on prog.delivery for delete using (delivered_by_org = app.current_org_id());
-- Indicator values and results: the business reports its own; the owner and assigned partners may too.
create policy report_read on prog.indicator_report for select using (prog.can_see_beneficiary(beneficiary_id));
create policy report_write on prog.indicator_report for all using (
  prog.can_see_beneficiary(beneficiary_id) and (reported_by_org = app.current_org_id() or prog.is_owner(programme_id) or app.is_ega())
) with check (
  prog.can_see_beneficiary(beneficiary_id) and (reported_by_org = app.current_org_id() or prog.is_owner(programme_id) or app.is_ega())
);
create policy result_read on prog.result for select using (prog.can_see_beneficiary(beneficiary_id));
create policy result_write on prog.result for all using (
  prog.can_see_beneficiary(beneficiary_id) and (recorded_by_org = app.current_org_id() or prog.is_owner(programme_id) or app.is_ega())
) with check (
  prog.can_see_beneficiary(beneficiary_id) and (recorded_by_org = app.current_org_id() or prog.is_owner(programme_id) or app.is_ega())
);
create policy review_read on prog.review for select using (app.is_ega() or prog.is_owner(programme_id));
create policy review_write on prog.review for all using (app.is_ega()) with check (app.is_ega());
create policy review_score_read on prog.review_score for select using (exists (select 1 from prog.review r where r.id = review_id));
create policy review_score_write on prog.review_score for all using (app.is_ega()) with check (app.is_ega());

grant select on prog.indicator, prog.review_dimension to app_user;
grant select, insert, update on prog.programme, prog.beneficiary, prog.milestone, prog.milestone_progress, prog.indicator_report, prog.result, prog.review, prog.review_score to app_user;
grant select, insert, delete on prog.partner_assignment, prog.delivery to app_user;
grant delete on prog.milestone, prog.indicator_report, prog.result to app_user;

-- Only the programme owner or EGA may mark evidence as independently verified, and the
-- verifier is recorded. Businesses and partners cannot verify their own figures.
create or replace function prog.check_verification() returns trigger
language plpgsql security definer set search_path = prog, app, pg_temp as $$
begin
  if new.evidence_quality = 'independently_verified' then
    if not (prog.is_owner(new.programme_id) or app.is_ega()) then
      raise exception 'only_owner_or_ega_verifies' using errcode = '42501';
    end if;
    if new.document_id is null then raise exception 'verification_needs_document' using errcode = '23514'; end if;
    new.verified_by_org := app.current_org_id();
  else
    new.verified_by_org := null;
  end if;
  return new;
end $$;
create trigger report_verification before insert or update on prog.indicator_report for each row execute function prog.check_verification();

create or replace function prog.check_result_verification() returns trigger
language plpgsql security definer set search_path = prog, app, pg_temp as $$
begin
  if new.evidence_quality = 'independently_verified' then
    if not (prog.is_owner(new.programme_id) or app.is_ega()) then
      raise exception 'only_owner_or_ega_verifies' using errcode = '42501';
    end if;
    if new.document_id is null then raise exception 'verification_needs_document' using errcode = '23514'; end if;
    new.verified_by_org := app.current_org_id();
  else
    new.verified_by_org := null;
  end if;
  return new;
end $$;
create trigger result_verification before insert or update on prog.result for each row execute function prog.check_result_verification();

-- Programme life cycle: draft -> active -> completed; draft or active -> cancelled. Closed programmes are read-only.
create or replace function prog.programme_rules() returns trigger
language plpgsql as $$
begin
  if old.status in ('completed', 'cancelled') then raise exception 'programme_closed' using errcode = '23514'; end if;
  if new.status <> old.status and not (
       (old.status = 'draft' and new.status in ('active', 'cancelled'))
    or (old.status = 'active' and new.status in ('completed', 'cancelled'))) then
    raise exception 'invalid_transition' using errcode = '23514';
  end if;
  if new.status = 'active' and old.status = 'draft' and (new.starts_on is null or cardinality(new.indicator_keys) = 0) then
    raise exception 'programme_incomplete' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger programme_rules before update on prog.programme for each row execute function prog.programme_rules();

-- Indicator keys and intervention keys must exist in the reference lists.
create or replace function prog.programme_keys() returns trigger
language plpgsql as $$
begin
  if exists (select 1 from unnest(new.indicator_keys) k where k not in (select key from prog.indicator)) then
    raise exception 'unknown_indicator' using errcode = '23514';
  end if;
  if exists (select 1 from unnest(new.intervention_keys) k where k not in (select key from edif.intervention)) then
    raise exception 'unknown_intervention' using errcode = '23514';
  end if;
  if exists (select 1 from unnest(new.edif_rounds) k where k not in ('baseline', 'progress', 'completion', 'follow_up')) then
    raise exception 'unknown_round' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger programme_keys before insert or update on prog.programme for each row execute function prog.programme_keys();

-- Programme owners and assigned partners can see the beneficiary's organisation record.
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
);

-- ---------------------------------------------------------------------------
-- Impact report: aggregates for the programme owner and EGA.
-- Figures are only shown when at least three beneficiaries contribute, so that no single
-- business's numbers can be read from the report.
-- ---------------------------------------------------------------------------
create or replace function prog.indicator_change(p_programme uuid, p_from text, p_to text, p_min_evidence text)
returns table (indicator_key text, beneficiaries int, from_total numeric, to_total numeric, verified int, documented int, self_reported int, estimated int)
language plpgsql stable security definer set search_path = prog, app, pg_temp as $$
begin
  if not (prog.is_owner(p_programme) or app.is_ega()) then raise exception 'not_allowed' using errcode = '42501'; end if;
  return query
  with pairs as (
    select a.indicator_key, a.beneficiary_id, a.value as v_from, b.value as v_to, b.evidence_quality as q_to, a.evidence_quality as q_from
      from prog.indicator_report a join prog.indicator_report b
        on b.beneficiary_id = a.beneficiary_id and b.indicator_key = a.indicator_key and b.period = p_to
     where a.programme_id = p_programme and a.period = p_from
       and (p_min_evidence = 'all' or (a.evidence_quality in ('documented', 'independently_verified') and b.evidence_quality in ('documented', 'independently_verified')))
  )
  select pr.indicator_key, count(*)::int, sum(pr.v_from), sum(pr.v_to),
         count(*) filter (where pr.q_to = 'independently_verified')::int,
         count(*) filter (where pr.q_to = 'documented')::int,
         count(*) filter (where pr.q_to = 'self_reported')::int,
         count(*) filter (where pr.q_to = 'estimated')::int
    from pairs pr group by pr.indicator_key having count(*) >= 3;
end $$;

create or replace function prog.edif_change(p_programme uuid, p_from text, p_to text)
returns table (dimension_name text, dimension_position int, beneficiaries int, from_avg numeric, to_avg numeric, framework_version text)
language plpgsql stable security definer set search_path = prog, edif, app, pg_temp as $$
begin
  if not (prog.is_owner(p_programme) or app.is_ega()) then raise exception 'not_allowed' using errcode = '42501'; end if;
  return query
  with latest as (
    select distinct on (a.org_id, a.round) a.id, a.org_id, a.round, a.framework_id
      from edif.assessment a join prog.beneficiary b on b.org_id = a.org_id and b.programme_id = p_programme
     where a.status = 'completed' and a.round in (p_from, p_to) and a.completed_at >= b.joined_at - interval '120 days'
     order by a.org_id, a.round, (a.kind = 'independent') desc, a.completed_at desc
  ), paired as (
    select f.org_id, f.id as from_id, t.id as to_id, f.framework_id
      from latest f join latest t on t.org_id = f.org_id and t.round = p_to and t.framework_id = f.framework_id
     where f.round = p_from
  )
  select d.name, d.position, count(*)::int, round(avg(sf.score), 2), round(avg(st.score), 2), fw.version
    from paired p
    join edif.dimension_score sf on sf.assessment_id = p.from_id
    join edif.dimension_score st on st.assessment_id = p.to_id and st.dimension_id = sf.dimension_id
    join edif.dimension d on d.id = sf.dimension_id
    join edif.framework fw on fw.id = p.framework_id
   group by d.name, d.position, fw.version having count(*) >= 3 order by d.position;
end $$;
grant execute on function prog.indicator_change(uuid, text, text, text), prog.edif_change(uuid, text, text) to app_user;

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into iam.permission (key, description, org_types) values
  ('programmes.read',  'View programmes, beneficiaries and impact reports', array['corporate', 'funder']),
  ('growth.report',    'Report business indicators to programmes', array['smme']),
  ('programmes.review','Carry out programme effectiveness reviews', array['ega']);
update iam.permission set org_types = array['corporate', 'funder'] where key = 'programmes.manage';
insert into iam.role_permission (role_id, permission_key)
select r.id, m.perm from iam.role r
  join (values
    ('corporate.admin', 'programmes.read'), ('corporate.programme_manager', 'programmes.read'), ('corporate.reviewer', 'programmes.read'),
    ('corporate.executive', 'programmes.read'),
    ('funder.admin', 'programmes.manage'), ('funder.admin', 'programmes.read'), ('funder.officer', 'programmes.read'),
    ('smme.owner', 'growth.report'), ('smme.member', 'growth.report'),
    ('partner.admin', 'interventions.record'), ('partner.practitioner', 'interventions.record'),
    ('ega.super_admin', 'programmes.review'), ('ega.operations', 'programmes.review')
  ) as m(role_key, perm) on m.role_key = r.key and r.org_id is null
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Development partners a programme owner can assign: only partners EGA has verified.
create or replace function prog.partner_directory() returns table (id uuid, name text, region_code text)
language sql stable security definer set search_path = org, pg_temp as $$
  select o.id, coalesce(o.trading_name, o.legal_name), o.region_code from org.organisation o
   where o.type = 'partner' and o.verification_status = 'verified' and app.current_org_id() is not null
   order by 2
$$;

-- Completed EDIF results of a beneficiary, for the people working with it. Scores only, no answers.
create or replace function prog.beneficiary_edif(p_beneficiary uuid)
returns table (assessment_id uuid, kind text, round text, overall_score numeric, completed_at timestamptz, framework_version text)
language sql stable security definer set search_path = prog, edif, app, pg_temp as $$
  select a.id, a.kind, a.round, a.overall_score, a.completed_at, f.version
    from prog.beneficiary b join edif.assessment a on a.org_id = b.org_id and a.status = 'completed'
    join edif.framework f on f.id = a.framework_id
   where b.id = p_beneficiary and prog.can_see_beneficiary(b.id)
   order by a.completed_at
$$;

-- Evidence must be a document of the business the figure is about.
create or replace function prog.document_belongs(p_document uuid, p_beneficiary uuid) returns boolean
language sql stable security definer set search_path = prog, doc, pg_temp as $$
  select exists (select 1 from doc.document d join prog.beneficiary b on b.org_id = d.org_id
                  where d.id = p_document and b.id = p_beneficiary and d.deleted_at is null)
$$;
grant execute on function prog.partner_directory(), prog.beneficiary_edif(uuid), prog.document_belongs(uuid, uuid) to app_user;

-- Programme owners see a review once EGA has completed it.
drop policy review_read on prog.review;
create policy review_read on prog.review for select using (app.is_ega() or (status = 'completed' and prog.is_owner(programme_id)));

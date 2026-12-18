-- EGA platform · migration 0005 · EGA Enterprise Development Impact Framework (EGA-EDIF)
--
-- Follows "EGA-EDIF Methodology Concept, Version 1.0" (supplied by EGA, 18 December 2026):
-- eight dimensions, five maturity levels, an equally weighted overall average, confidence ratings
-- from evidence quality, development plans and an intervention library.
--
-- The concept note states it is "not yet a validated assessment instrument" and that indicators,
-- questions and scoring guidance are still to be written and reviewed. So version 1.0 is loaded as a
-- DRAFT with its dimensions and levels only. EGA adds the indicators in the framework editor, a second
-- EGA reviewer signs it off, and only then can businesses be assessed with it.
--
-- Governance rules from section 10 that the database enforces:
--   * published versions cannot change; every assessment keeps the version it was scored under;
--   * the person who submits a version for sign-off cannot also approve it;
--   * businesses can ask for factual corrections, and every score change after completion is recorded;
--   * commissioning organisations cannot score or edit assessments.

create schema edif;
grant usage on schema edif to app_user;

-- ---------------------------------------------------------------------------
-- Framework definition
-- ---------------------------------------------------------------------------
create table edif.framework (
  id              uuid primary key default gen_random_uuid(),
  code            text not null default 'EGA-EDIF',
  version         text not null,
  title           text not null,
  status          text not null default 'draft' check (status in ('draft', 'in_review', 'published', 'retired')),
  description     text not null default '',
  disclaimer      text not null default '',
  gap_threshold   numeric(3, 2) not null default 3.00 check (gap_threshold between 1 and 5),
  based_on_id     uuid references edif.framework(id),
  submitted_by    uuid references iam."user"(id),
  submitted_at    timestamptz,
  published_by    uuid references iam."user"(id),
  published_at    timestamptz,
  review_note     text,
  created_by      uuid references iam."user"(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (code, version)
);
create trigger framework_touch before update on edif.framework for each row execute function app.touch_updated_at();

create table edif.dimension (
  id            uuid primary key default gen_random_uuid(),
  framework_id  uuid not null references edif.framework(id) on delete cascade,
  key           text not null,
  name          text not null,
  focus         text not null default '',
  position      int not null,
  -- Section 5: equal weighting until evidence justifies otherwise. Kept as data for later versions.
  weight        numeric(5, 2) not null default 1 check (weight > 0),
  unique (framework_id, key)
);

create table edif.level (
  framework_id  uuid not null references edif.framework(id) on delete cascade,
  level         int not null check (level between 1 and 5),
  name          text not null,
  description   text not null,
  primary key (framework_id, level)
);

create table edif.indicator (
  id                   uuid primary key default gen_random_uuid(),
  dimension_id         uuid not null references edif.dimension(id) on delete cascade,
  code                 text not null,
  position             int not null,
  question             text not null check (length(question) between 5 and 600),
  help                 text not null default '',
  -- What each answer means, from level 1 to 5, as the business sees it.
  options              text[] not null check (cardinality(options) = 5),
  evidence_guidance    text not null default '',
  evidence_from_level  int check (evidence_from_level between 1 and 5), -- answers at or above this need evidence
  suggested_intervention text,                                        -- edif.intervention key
  created_at           timestamptz not null default now(),
  unique (dimension_id, code)
);

-- Published and retired versions are locked, including their dimensions, levels and indicators.
create or replace function edif.assert_editable(p_framework uuid) returns void
language plpgsql stable security definer set search_path = edif, pg_temp as $$
begin
  if exists (select 1 from edif.framework where id = p_framework and status in ('published', 'retired', 'in_review')) then
    raise exception 'framework_locked' using errcode = '23514';
  end if;
end $$;

create or replace function edif.lock_children() returns trigger
language plpgsql security definer set search_path = edif, pg_temp as $$
declare v_fw uuid;
begin
  if tg_table_name = 'indicator' then
    select framework_id into v_fw from edif.dimension where id = coalesce(new.dimension_id, old.dimension_id);
  else
    v_fw := coalesce(new.framework_id, old.framework_id);
  end if;
  perform edif.assert_editable(v_fw);
  return coalesce(new, old);
end $$;
create trigger dimension_lock before insert or update or delete on edif.dimension for each row execute function edif.lock_children();
create trigger level_lock before insert or update or delete on edif.level for each row execute function edif.lock_children();
create trigger indicator_lock before insert or update or delete on edif.indicator for each row execute function edif.lock_children();

create or replace function edif.framework_rules() returns trigger
language plpgsql security definer set search_path = edif, app, pg_temp as $$
begin
  if old.status in ('published', 'retired') and (new.title, new.description, new.disclaimer, new.gap_threshold, new.version)
       is distinct from (old.title, old.description, old.disclaimer, old.gap_threshold, old.version) then
    raise exception 'framework_locked' using errcode = '23514';
  end if;
  if new.status = 'published' and old.status <> 'published' then
    if old.status <> 'in_review' then raise exception 'needs_review' using errcode = '23514'; end if;
    if new.published_by is null or new.published_by = old.submitted_by then
      raise exception 'reviewer_must_differ' using errcode = '23514';
    end if;
    if exists (select 1 from edif.dimension d where d.framework_id = new.id
               and not exists (select 1 from edif.indicator i where i.dimension_id = d.id)) then
      raise exception 'dimension_without_indicators' using errcode = '23514';
    end if;
    new.published_at := now();
  end if;
  if new.status = 'retired' and old.status <> 'published' then raise exception 'invalid_status' using errcode = '23514'; end if;
  return new;
end $$;
create trigger framework_rules before update on edif.framework for each row execute function edif.framework_rules();

-- Intervention library (section 7). Each intervention lists the dimensions it usually addresses;
-- EGA can change the mapping, which is a starting point for suggestions, not a rule.
create table edif.intervention (
  key             text primary key,
  name            text not null,
  description     text not null default '',
  dimension_keys  text[] not null default '{}',
  is_active       boolean not null default true,
  position        int not null
);

-- ---------------------------------------------------------------------------
-- Assessments
-- ---------------------------------------------------------------------------
create table edif.assessment (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references org.organisation(id) on delete cascade,
  framework_id      uuid not null references edif.framework(id),
  kind              text not null check (kind in ('self', 'independent')),
  round             text not null default 'baseline' check (round in ('baseline', 'progress', 'completion', 'follow_up')),
  status            text not null check (status in ('in_progress', 'requested', 'assigned', 'completed', 'cancelled')),
  assessor_org_id   uuid references org.organisation(id),
  commissioned_by   uuid references org.organisation(id),     -- recorded for transparency; gives no say in scores
  consent_at        timestamptz,                              -- the SMME agreed the assessor may see its full Passport
  overall_score     numeric(3, 2),
  completed_at      timestamptz,
  completed_by      uuid references iam."user"(id),
  requested_by      uuid not null references iam."user"(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (kind = 'independent' or (assessor_org_id is null and status in ('in_progress', 'completed', 'cancelled'))),
  check (kind = 'self' or status <> 'in_progress')
);
create index assessment_org on edif.assessment (org_id, created_at desc);
create trigger assessment_touch before update on edif.assessment for each row execute function app.touch_updated_at();

create table edif.response (
  assessment_id      uuid not null references edif.assessment(id) on delete cascade,
  indicator_id       uuid not null references edif.indicator(id),
  level              int not null check (level between 1 and 5),
  note               text not null default '' check (length(note) <= 2000),
  document_ids       uuid[] not null default '{}',
  -- section 9: self_reported, documented, independently_verified or estimated
  evidence_quality   text not null default 'self_reported' check (evidence_quality in ('self_reported', 'documented', 'independently_verified', 'estimated')),
  answered_by        uuid not null references iam."user"(id),
  answered_by_org    uuid not null references org.organisation(id),
  updated_at         timestamptz not null default now(),
  primary key (assessment_id, indicator_id)
);

create table edif.dimension_score (
  assessment_id  uuid not null references edif.assessment(id) on delete cascade,
  dimension_id   uuid not null references edif.dimension(id),
  score          numeric(3, 2) not null check (score between 1 and 5),
  calculated     numeric(3, 2),             -- the average of the answers, kept when an assessor adjusts the score
  confidence     text not null check (confidence in ('low', 'medium', 'high')),
  rationale      text not null default '',
  scored_by      uuid references iam."user"(id),
  primary key (assessment_id, dimension_id),
  check (calculated is null or score = calculated or length(rationale) >= 10)
);

-- After an assessment is completed, every change to a score is recorded with its reason.
create table edif.score_change (
  id             bigint generated always as identity primary key,
  assessment_id  uuid not null references edif.assessment(id) on delete cascade,
  dimension_id   uuid not null references edif.dimension(id),
  old_score      numeric(3, 2) not null,
  new_score      numeric(3, 2) not null,
  reason         text not null check (length(reason) >= 10),
  correction_id  uuid,
  changed_by     uuid not null references iam."user"(id),
  changed_at     timestamptz not null default now()
);

-- Section 10: businesses can ask for factual inaccuracies to be corrected.
create table edif.correction_request (
  id             uuid primary key default gen_random_uuid(),
  assessment_id  uuid not null references edif.assessment(id) on delete cascade,
  dimension_id   uuid references edif.dimension(id),
  message        text not null check (length(message) between 10 and 4000),
  status         text not null default 'open' check (status in ('open', 'corrected', 'declined')),
  response       text,
  raised_by      uuid not null references iam."user"(id),
  raised_at      timestamptz not null default now(),
  resolved_by    uuid references iam."user"(id),
  resolved_at    timestamptz,
  check (status = 'open' or length(coalesce(response, '')) >= 10)
);

-- ---------------------------------------------------------------------------
-- Development plans (section 6)
-- ---------------------------------------------------------------------------
create table edif.plan (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references org.organisation(id) on delete cascade,
  assessment_id  uuid references edif.assessment(id),
  title          text not null default 'Development plan',
  status         text not null default 'active' check (status in ('active', 'completed', 'archived')),
  created_by     uuid not null references iam."user"(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create trigger plan_touch before update on edif.plan for each row execute function app.touch_updated_at();

create table edif.plan_item (
  id                  uuid primary key default gen_random_uuid(),
  plan_id             uuid not null references edif.plan(id) on delete cascade,
  dimension_id        uuid references edif.dimension(id),
  gap                 text not null check (length(gap) between 3 and 1000),
  intervention_key    text references edif.intervention(key),
  action              text not null check (length(action) between 3 and 1000),
  provider_org_id     uuid references org.organisation(id),        -- recommended partner, if any
  opportunity_id      uuid references opp.opportunity(id),         -- related support or funding opportunity, if any
  priority            text not null default 'medium' check (priority in ('high', 'medium', 'low')),
  responsible         text not null default '',
  target_date         date,
  expected_outcome    text not null default '',
  progress_indicator  text not null default '',
  status              text not null default 'proposed' check (status in ('proposed', 'not_started', 'in_progress', 'done', 'dropped')),
  progress_note       text not null default '',
  outcome_evidence    text check (outcome_evidence in ('self_reported', 'documented', 'independently_verified', 'estimated')),
  position            int not null default 0,
  created_by          uuid not null references iam."user"(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create trigger plan_item_touch before update on edif.plan_item for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
create or replace function edif.is_assessor(p_assessment uuid) returns boolean
language sql stable security definer set search_path = edif, app, pg_temp as $$
  select exists (select 1 from edif.assessment a where a.id = p_assessment and a.assessor_org_id = app.current_org_id()
                 and a.status in ('assigned', 'completed'))
$$;
create or replace function edif.can_see_assessment(p_assessment uuid) returns boolean
language sql stable security definer set search_path = edif, app, pg_temp as $$
  select exists (select 1 from edif.assessment a where a.id = p_assessment
                 and (a.org_id = app.current_org_id() or app.is_ega() or a.assessor_org_id = app.current_org_id()))
$$;
grant execute on function edif.is_assessor(uuid), edif.can_see_assessment(uuid), edif.assert_editable(uuid) to app_user;

alter table edif.framework enable row level security;
alter table edif.dimension enable row level security;
alter table edif.level enable row level security;
alter table edif.indicator enable row level security;
alter table edif.intervention enable row level security;
alter table edif.assessment enable row level security;
alter table edif.response enable row level security;
alter table edif.dimension_score enable row level security;
alter table edif.score_change enable row level security;
alter table edif.correction_request enable row level security;
alter table edif.plan enable row level security;
alter table edif.plan_item enable row level security;

-- Framework: published and retired versions are readable by everyone signed in; drafts by EGA only.
create policy framework_read on edif.framework for select using (status in ('published', 'retired') or app.is_ega());
create policy framework_write on edif.framework for all using (app.is_ega()) with check (app.is_ega());
create policy dimension_read on edif.dimension for select using (exists (select 1 from edif.framework f where f.id = framework_id));
create policy dimension_write on edif.dimension for all using (app.is_ega()) with check (app.is_ega());
create policy level_read on edif.level for select using (exists (select 1 from edif.framework f where f.id = framework_id));
create policy level_write on edif.level for all using (app.is_ega()) with check (app.is_ega());
create policy indicator_read on edif.indicator for select using (exists (select 1 from edif.dimension d where d.id = dimension_id));
create policy indicator_write on edif.indicator for all using (app.is_ega()) with check (app.is_ega());
create policy intervention_read on edif.intervention for select using (true);
create policy intervention_write on edif.intervention for all using (app.is_ega()) with check (app.is_ega());

-- Assessments: the business, EGA and the assigned assessor. Others see a summary of completed
-- assessments only through the Passport (shared tier), served by the API.
create policy assessment_read on edif.assessment for select using (
  org_id = app.current_org_id() or app.is_ega() or assessor_org_id = app.current_org_id()
  or (status = 'completed' and 'shared' = any (passport.viewer_tiers(org_id)))
);
create policy assessment_insert on edif.assessment for insert with check (org_id = app.current_org_id() and requested_by = app.current_user_id());
create policy assessment_update on edif.assessment for update using (
  org_id = app.current_org_id() or app.is_ega() or assessor_org_id = app.current_org_id()
);
grant select, insert on edif.assessment to app_user;
grant update (status, assessor_org_id, consent_at, overall_score, completed_at, completed_by) on edif.assessment to app_user;

-- Who may change an assessment's status, and when. The business runs its own self-assessment and
-- can cancel before completion; only EGA assigns an assessor; only the assessor completes an
-- independent assessment. A completed assessment stays completed.
create or replace function edif.assessment_rules() returns trigger
language plpgsql security definer set search_path = edif, app, pg_temp as $$
declare v_actor uuid := app.current_org_id();
begin
  if new.org_id <> old.org_id or new.framework_id <> old.framework_id or new.kind <> old.kind then
    raise exception 'immutable' using errcode = '23514';
  end if;
  if new.assessor_org_id is distinct from old.assessor_org_id and not app.is_ega() then
    raise exception 'only_ega_assigns' using errcode = '42501';
  end if;
  if new.status <> old.status then
    if old.status in ('completed', 'cancelled') then raise exception 'invalid_transition' using errcode = '23514'; end if;
    if new.status = 'cancelled' and v_actor <> old.org_id then raise exception 'invalid_transition' using errcode = '23514'; end if;
    if new.status = 'assigned' and not (app.is_ega() and old.status = 'requested' and new.assessor_org_id is not null) then
      raise exception 'invalid_transition' using errcode = '23514';
    end if;
    if new.status = 'completed' then
      if old.kind = 'self' and v_actor <> old.org_id then raise exception 'invalid_transition' using errcode = '23514'; end if;
      if old.kind = 'independent' and (old.status <> 'assigned' or v_actor is distinct from old.assessor_org_id) then
        raise exception 'invalid_transition' using errcode = '23514';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger assessment_rules before update on edif.assessment for each row execute function edif.assessment_rules();

-- Answers: the business answers its self-assessment; the assessor answers an independent one.
-- Nobody changes answers after completion.
create or replace function edif.can_answer(p_assessment uuid) returns boolean
language sql stable security definer set search_path = edif, app, pg_temp as $$
  select exists (select 1 from edif.assessment a where a.id = p_assessment and (
    (a.kind = 'self' and a.status = 'in_progress' and a.org_id = app.current_org_id())
    or (a.kind = 'independent' and a.status = 'assigned' and a.assessor_org_id = app.current_org_id())))
$$;
grant execute on function edif.can_answer(uuid) to app_user;

create policy response_read on edif.response for select using (edif.can_see_assessment(assessment_id));
create policy response_write on edif.response for all using (edif.can_answer(assessment_id)) with check (edif.can_answer(assessment_id) and answered_by_org = app.current_org_id());
grant select, insert, update, delete on edif.response to app_user;

create policy score_read on edif.dimension_score for select using (exists (select 1 from edif.assessment a where a.id = assessment_id));
create policy score_write on edif.dimension_score for all using (edif.can_answer(assessment_id) or edif.is_assessor(assessment_id) or app.is_ega())
  with check (edif.can_answer(assessment_id) or edif.is_assessor(assessment_id) or app.is_ega());
grant select, insert, update on edif.dimension_score to app_user;

create policy score_change_read on edif.score_change for select using (edif.can_see_assessment(assessment_id));
create policy score_change_insert on edif.score_change for insert with check (edif.is_assessor(assessment_id) or app.is_ega());
grant select, insert on edif.score_change to app_user;

create policy correction_read on edif.correction_request for select using (edif.can_see_assessment(assessment_id));
create policy correction_insert on edif.correction_request for insert with check (
  exists (select 1 from edif.assessment a where a.id = assessment_id and a.org_id = app.current_org_id() and a.status = 'completed' and a.kind = 'independent')
);
create policy correction_update on edif.correction_request for update using (edif.is_assessor(assessment_id) or app.is_ega());
grant select, insert on edif.correction_request to app_user;
grant update (status, response, resolved_by, resolved_at) on edif.correction_request to app_user;

create or replace function edif.can_edit_plan(p_plan uuid) returns boolean
language sql stable security definer set search_path = edif, app, pg_temp as $$
  select exists (select 1 from edif.plan p left join edif.assessment a on a.id = p.assessment_id
                 where p.id = p_plan and (p.org_id = app.current_org_id() or app.is_ega()
                   or (a.assessor_org_id = app.current_org_id() and a.status in ('assigned', 'completed'))))
$$;
grant execute on function edif.can_edit_plan(uuid) to app_user;
create policy plan_read on edif.plan for select using (org_id = app.current_org_id() or app.is_ega() or edif.is_assessor(assessment_id));
create policy plan_insert on edif.plan for insert with check (
  org_id = app.current_org_id() or app.is_ega()
  or exists (select 1 from edif.assessment a where a.id = assessment_id and a.assessor_org_id = app.current_org_id())
);
create policy plan_update on edif.plan for update using (org_id = app.current_org_id() or app.is_ega() or edif.is_assessor(assessment_id));
grant select, insert on edif.plan to app_user;
grant update (title, status) on edif.plan to app_user;
create policy plan_item_all on edif.plan_item for all using (edif.can_edit_plan(plan_id)) with check (edif.can_edit_plan(plan_id));
grant select, insert, update, delete on edif.plan_item to app_user;

grant select on edif.level, edif.intervention to app_user;
grant select, insert, update, delete on edif.dimension, edif.indicator to app_user;
grant insert, update (key, name, description, dimension_keys, is_active, position) on edif.intervention to app_user;
grant select, insert on edif.framework to app_user;
grant update (title, description, disclaimer, gap_threshold, version, status, submitted_by, submitted_at, published_by, review_note) on edif.framework to app_user;
grant update (name, description) on edif.level to app_user;
grant insert on edif.level to app_user;

-- An independent assessor sees the business's whole Passport while assessing, and for 30 days
-- after completing (to handle correction requests), because the business agreed to it when requesting.
create or replace function passport.viewer_tiers(p_subject uuid) returns text[]
language plpgsql stable security definer set search_path = org, consent, edif, app, pg_temp as $$
declare
  v_viewer uuid := app.current_org_id();
  v_tiers text[] := '{}';
  v_discoverable boolean;
  v_granted text[];
begin
  if v_viewer is null then return v_tiers; end if;
  if v_viewer = p_subject or app.is_ega() then
    return array['public', 'platform', 'shared', 'confidential'];
  end if;
  if exists (select 1 from edif.assessment a where a.org_id = p_subject and a.assessor_org_id = v_viewer and a.consent_at is not null
             and (a.status = 'assigned' or (a.status = 'completed' and a.completed_at > now() - interval '30 days'))) then
    return array['public', 'platform', 'shared', 'confidential'];
  end if;
  select is_discoverable into v_discoverable from org.organisation where id = p_subject and type = 'smme';
  if coalesce(v_discoverable, false) and exists (
       select 1 from org.organisation v
        where v.id = v_viewer and v.type in ('corporate', 'partner', 'funder') and v.verification_status = 'verified') then
    v_tiers := array['public', 'platform'];
  end if;
  select coalesce(array_agg(distinct t), '{}') into v_granted
    from consent."grant" g, unnest(g.tiers) t
   where g.grantor_org_id = p_subject and g.recipient_org_id = v_viewer
     and g.revoked_at is null and (g.expires_at is null or g.expires_at > now());
  if cardinality(v_granted) > 0 then
    v_tiers := v_tiers || array['public'] || v_granted;
  end if;
  return array(select distinct unnest(v_tiers));
end $$;

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into iam.permission (key, description, org_types) values
  ('edif.framework.manage',  'Edit EDIF framework drafts and submit them for sign-off', array['ega']),
  ('edif.framework.approve', 'Sign off and publish EDIF framework versions (not one you submitted)', array['ega']),
  ('edif.assess',            'Carry out independent EDIF assessments assigned to the organisation', array['ega', 'partner']),
  ('edif.assign',            'Assign independent assessments to EGA or a partner', array['ega']);

insert into iam.role_permission (role_id, permission_key)
select r.id, m.perm from iam.role r
  join (values
    ('ega.super_admin', 'edif.framework.manage'), ('ega.super_admin', 'edif.framework.approve'), ('ega.super_admin', 'edif.assess'), ('ega.super_admin', 'edif.assign'),
    ('ega.platform_admin', 'edif.framework.manage'), ('ega.platform_admin', 'edif.assign'),
    ('ega.operations', 'edif.assess'), ('ega.operations', 'edif.assign'),
    ('partner.admin', 'edif.assess'), ('partner.practitioner', 'edif.assess')
  ) as m(role_key, perm) on m.role_key = r.key and r.org_id is null
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- EGA-EDIF Version 1.0, from EGA's methodology concept (draft: no indicators yet)
-- ---------------------------------------------------------------------------
with fw as (
  insert into edif.framework (version, title, status, description, disclaimer, gap_threshold)
  values ('1.0', 'EGA Enterprise Development Impact Framework', 'draft',
    'A structured methodology to assess enterprise maturity, identify development needs, recommend relevant interventions and measure business progress. It moves enterprise development away from generic interventions towards evidence-based, business-specific support.',
    'A maturity score should not be interpreted as a guarantee of financial success, procurement readiness or funding eligibility.',
    3.00)
  returning id
), dims as (
  insert into edif.dimension (framework_id, key, name, focus, position)
  select fw.id, d.key, d.name, d.focus, d.pos from fw, (values
    ('strategy',   'Business Strategy',          'Business model, planning, objectives and growth strategy.', 1),
    ('finance',    'Financial Management',       'Cash flow, financial controls, budgeting and sustainability.', 2),
    ('market',     'Market Access',              'Customers, sales channels, procurement and market expansion.', 3),
    ('operations', 'Operational Capability',     'Processes, capacity, systems and service delivery.', 4),
    ('technology', 'Technology Maturity',        'Digital tools, infrastructure, cybersecurity and automation.', 5),
    ('people',     'Human Capital',              'Skills, leadership, staffing and organisational capacity.', 6),
    ('governance', 'Governance and Compliance',  'Registration, regulatory compliance, governance and risk management.', 7),
    ('resilience', 'Resilience and Growth',      'Adaptability, competitiveness, innovation and long-term sustainability.', 8)
  ) as d(key, name, focus, pos)
  returning 1
)
insert into edif.level (framework_id, level, name, description)
select fw.id, l.lvl, l.name, l.descr from fw, (values
  (1, 'Foundational', 'The business has significant gaps and limited formal processes. Basic business structures and practices need to be established.'),
  (2, 'Developing',   'Some processes and capabilities exist, but implementation is inconsistent and requires improvement.'),
  (3, 'Established',  'The business has functional systems and processes and can operate with reasonable consistency.'),
  (4, 'Advanced',     'The business demonstrates strong management practices, operational capability and readiness for expansion.'),
  (5, 'Growth Ready', 'The business demonstrates mature capabilities, sustainable operating practices and readiness for significant growth, expansion or larger commercial opportunities.')
) as l(lvl, name, descr);

insert into edif.intervention (key, name, dimension_keys, position) values
  ('strategy_development',   'Business strategy development',               array['strategy', 'resilience'], 1),
  ('financial_management',   'Financial management support',                array['finance'], 2),
  ('bookkeeping_systems',    'Accounting and bookkeeping systems',          array['finance', 'technology'], 3),
  ('working_capital',        'Working capital support',                     array['finance'], 4),
  ('sales_marketing',        'Sales and marketing development',             array['market'], 5),
  ('supplier_readiness',     'Procurement and supplier readiness',          array['market', 'governance'], 6),
  ('technology_adoption',    'Technology adoption',                         array['technology'], 7),
  ('software_cloud',         'Software and cloud solutions',                array['technology', 'operations'], 8),
  ('cybersecurity',          'Cybersecurity',                               array['technology'], 9),
  ('certification',          'Certification and compliance',                array['governance', 'operations'], 10),
  ('operational_improvement','Operational improvement',                     array['operations'], 11),
  ('hr_development',         'Human resource development',                  array['people'], 12),
  ('mentorship',             'Mentorship and executive coaching',           array['people', 'strategy'], 13),
  ('export_readiness',       'Export readiness',                            array['market', 'resilience'], 14),
  ('market_partnerships',    'Market access and commercial partnerships',   array['market', 'resilience'], 15);

-- The EGA organisation's id, so any workspace can address notifications to EGA.
create or replace function edif.ega_org() returns table (id uuid)
language sql stable security definer set search_path = org, pg_temp as $$
  select id from org.organisation where type = 'ega' limit 1
$$;
grant execute on function edif.ega_org() to app_user;

-- Names of the verified organisations recommended in development plans (they are public-facing providers).
create or replace function edif.provider_name(p_org uuid) returns text
language sql stable security definer set search_path = org, pg_temp as $$
  select coalesce(trading_name, legal_name) from org.organisation
   where id = p_org and type in ('corporate', 'partner', 'funder', 'ega') and verification_status = 'verified'
$$;
grant execute on function edif.provider_name(uuid) to app_user;

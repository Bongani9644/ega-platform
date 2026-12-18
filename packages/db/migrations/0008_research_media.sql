-- EGA platform · migration 0008 · Research and media publishing, research analytics
--
-- One editorial system for EGA Research and EGA Media (brief sections 4.5, 4.6, 11 and 12):
-- authoring, a second editor's review before anything is published or scheduled, scheduling,
-- categories and tags, audio and video embeds, search descriptions, sponsorship disclosure and
-- a public log of corrections. Partners and sponsors have no part in editing or approving.
--
-- Research analytics use only businesses that agreed to research use, only aggregates, and hide
-- groups under ten businesses. Platform users are described as platform participants, never as a
-- representative sample of all SMMEs.

create schema content;
grant usage on schema content to app_user;

create table content.series (
  key          text primary key,
  name         text not null,
  description  text not null,
  formats      text[] not null,
  position     int not null,
  is_active    boolean not null default true
);
-- The four content areas named in the brief (section 12).
insert into content.series (key, name, description, formats, position) values
  ('smme_stories',      'The SMME Stories',       'Interviews with entrepreneurs and business owners.', array['podcast', 'video', 'interview'], 1),
  ('inside_corporate_esd', 'Inside Corporate ESD', 'Discussions with corporate enterprise development professionals.', array['podcast', 'video', 'interview'], 2),
  ('ega_roundtable',    'EGA Roundtable',         'Industry discussions involving corporates, SMMEs, funders and experts.', array['video', 'podcast'], 3),
  ('business_on_the_ground', 'Business on the Ground', 'Business visits, practical stories and documentaries.', array['video', 'article'], 4);

create table content.topic (
  key       text primary key,
  name      text not null,
  position  int not null
);
-- Research topics from the brief (section 4.5).
insert into content.topic (key, name, position) values
  ('enterprise_development', 'Enterprise development', 1),
  ('smme_development',       'SMME development', 2),
  ('technology_adoption',    'Technology adoption', 3),
  ('access_to_finance',      'Access to finance', 4),
  ('market_access',          'Market access', 5),
  ('corporate_esd',          'Corporate ESD', 6),
  ('policy',                 'Policy and industry', 7);

create table content.item (
  id               uuid primary key default gen_random_uuid(),
  area             text not null check (area in ('research', 'media')),
  kind             text not null check (kind in (
                     'report', 'insight', 'policy_commentary',                                       -- research
                     'article', 'interview', 'podcast', 'video', 'news', 'case_study', 'success_story', 'announcement')),
  series_key       text references content.series(key),
  title            text not null check (length(title) between 5 and 200),
  slug             text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 120),
  summary          text not null default '' check (length(summary) <= 400),
  body             text not null default '' check (length(body) <= 100000),   -- plain text with simple formatting (headings, lists, links)
  transcript       text not null default '' check (length(transcript) <= 200000),
  media_url        text check (media_url is null or media_url ~ '^https://'),
  topics           text[] not null default '{}',
  tags             text[] not null default '{}' check (cardinality(tags) <= 20),
  sectors          text[] not null default '{}',
  author_name      text not null default '' check (length(author_name) <= 120),
  guest_consent    text not null default 'not_needed' check (guest_consent in ('not_needed', 'received', 'not_received')),
  sponsor_name     text check (sponsor_name is null or length(sponsor_name) between 2 and 120),
  seo_description  text not null default '' check (length(seo_description) <= 160),
  status           text not null default 'draft' check (status in ('draft', 'in_review', 'scheduled', 'published', 'archived')),
  publish_at       timestamptz,
  published_at     timestamptz,
  review_note      text not null default '',
  created_by       uuid not null references iam."user"(id),
  submitted_by     uuid references iam."user"(id),
  approved_by      uuid references iam."user"(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check ((area = 'research') = (kind in ('report', 'insight', 'policy_commentary'))),
  check (series_key is null or area = 'media'),
  check (status <> 'scheduled' or publish_at is not null)
);
create index item_public on content.item (area, status, published_at desc);
create trigger item_touch before update on content.item for each row execute function app.touch_updated_at();

-- A downloadable file (PDF) for a publication. Public only once scanned clean and the item is published.
create table content.file (
  item_id       uuid primary key references content.item(id) on delete cascade,
  file_name     text not null,
  content_type  text not null check (content_type = 'application/pdf'),
  size_bytes    bigint not null check (size_bytes > 0),
  sha256        text not null,
  storage_key   text not null unique,
  scan_status   text not null check (scan_status in ('clean', 'not_scanned')),
  uploaded_by   uuid not null references iam."user"(id),
  uploaded_at   timestamptz not null default now()
);

-- Changes to published content, shown on the page.
create table content.correction (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references content.item(id) on delete cascade,
  note        text not null check (length(note) between 10 and 1000),
  created_by  uuid not null references iam."user"(id),
  created_at  timestamptz not null default now()
);

-- Editorial workflow: a second editor approves; nothing with a missing guest release goes out;
-- edits to published content need a correction note (written by the API in the same transaction).
create or replace function content.item_rules() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.status <> old.status then
    if not (
         (old.status = 'draft' and new.status = 'in_review')
      or (old.status = 'in_review' and new.status in ('draft', 'scheduled', 'published'))
      or (old.status = 'scheduled' and new.status in ('published', 'draft'))
      or (old.status = 'published' and new.status = 'archived')
      or (old.status = 'archived' and new.status = 'published')) then
      raise exception 'invalid_transition' using errcode = '23514';
    end if;
    if new.status = 'in_review' then new.submitted_by := app.current_user_id(); end if;
    if old.status = 'in_review' and new.status in ('scheduled', 'published') then
      if old.submitted_by = app.current_user_id() then raise exception 'reviewer_must_differ' using errcode = '23514'; end if;
      new.approved_by := app.current_user_id();
    end if;
  end if;
  if new.status in ('in_review', 'scheduled', 'published') and new.guest_consent = 'not_received' then
    raise exception 'guest_consent_missing' using errcode = '23514';
  end if;
  if new.status = 'published' and new.published_at is null then
    new.published_at := coalesce(case when new.publish_at <= now() then new.publish_at end, now());
  end if;
  return new;
end $$;
create trigger item_rules before insert or update on content.item for each row execute function content.item_rules();

-- Published, or scheduled and due.
create or replace function content.is_live(p_status text, p_publish_at timestamptz) returns boolean
language sql immutable as $$ select p_status = 'published' or (p_status = 'scheduled' and p_publish_at <= now()) $$;

alter table content.item enable row level security;
alter table content.file enable row level security;
alter table content.correction enable row level security;
-- Only EGA edits. Public pages read through the API's public endpoints.
create policy item_ega on content.item for all using (app.is_ega()) with check (app.is_ega());
create policy file_ega on content.file for all using (app.is_ega()) with check (app.is_ega());
create policy correction_ega on content.correction for all using (app.is_ega()) with check (app.is_ega());
grant select on content.series, content.topic to app_user;
grant select, insert, update, delete on content.item, content.file to app_user;
grant select, insert on content.correction to app_user;

-- ---------------------------------------------------------------------------
-- Research analytics
-- ---------------------------------------------------------------------------
-- A business's agreement that EGA may include its information, anonymised and aggregated, in research.
alter table org.organisation add column research_consent_at timestamptz;
grant update (research_consent_at) on org.organisation to app_user;

create schema research;
grant usage on schema research to app_user;

-- The smallest group the research tools will show.
create or replace function research.min_group() returns int language sql immutable as $$ select 10 $$;

-- Cohort EDIF profile: average dimension scores, on one framework version and round, for businesses
-- that agreed to research use. Groups under research.min_group() are not returned.
create or replace function research.edif_cohort(p_framework uuid, p_round text, p_industry text, p_region text)
returns table (dimension_name text, dimension_position int, businesses int, average numeric, documented_share numeric)
language plpgsql stable security definer set search_path = research, edif, org, app, pg_temp as $$
begin
  if not (app.is_ega() and exists (select 1 from iam.role_permission rp join org.membership m on m.role_id = rp.role_id
           where m.user_id = app.current_user_id() and m.org_id = app.current_org_id() and rp.permission_key = 'research.analyse')) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return query
  with latest as (
    select distinct on (a.org_id) a.id, a.org_id
      from edif.assessment a join org.organisation o on o.id = a.org_id
     where a.status = 'completed' and a.framework_id = p_framework and a.round = p_round
       and o.research_consent_at is not null and not o.is_demo
       and (coalesce(p_industry, '') = '' or o.industry_code = p_industry or o.industry_code like p_industry || '.%')
       and (coalesce(p_region, '') = '' or o.region_code = p_region)
     order by a.org_id, (a.kind = 'independent') desc, a.completed_at desc
  )
  select d.name, d.position, count(*)::int, round(avg(s.score), 2),
         round(avg((select count(*) filter (where r.evidence_quality in ('documented', 'independently_verified'))::numeric / nullif(count(*), 0)
                      from edif.response r join edif.indicator i on i.id = r.indicator_id
                     where r.assessment_id = l.id and i.dimension_id = d.id)), 2)
    from latest l join edif.dimension_score s on s.assessment_id = l.id join edif.dimension d on d.id = s.dimension_id
   group by d.name, d.position having count(*) >= research.min_group() order by d.position;
end $$;

-- Average overall score by region, same rules.
create or replace function research.edif_by_region(p_framework uuid, p_round text, p_industry text)
returns table (region_code text, region_name text, businesses int, average numeric)
language plpgsql stable security definer set search_path = research, edif, org, config, app, pg_temp as $$
begin
  if not (app.is_ega() and exists (select 1 from iam.role_permission rp join org.membership m on m.role_id = rp.role_id
           where m.user_id = app.current_user_id() and m.org_id = app.current_org_id() and rp.permission_key = 'research.analyse')) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return query
  with latest as (
    select distinct on (a.org_id) a.org_id, a.overall_score, o.region_code
      from edif.assessment a join org.organisation o on o.id = a.org_id
     where a.status = 'completed' and a.framework_id = p_framework and a.round = p_round
       and o.research_consent_at is not null and not o.is_demo
       and (coalesce(p_industry, '') = '' or o.industry_code = p_industry or o.industry_code like p_industry || '.%')
     order by a.org_id, (a.kind = 'independent') desc, a.completed_at desc
  )
  select r.code::text, r.name, count(l.org_id)::int,
         case when count(l.org_id) >= research.min_group() then round(avg(l.overall_score), 2) end
    from config.region r join latest l on l.region_code = r.code
   group by r.code, r.name order by r.name;
end $$;

-- How many businesses are available for research, by consent; counts only.
create or replace function research.coverage()
returns table (smmes int, consented int, consented_with_assessment int)
language sql stable security definer set search_path = org, edif, app, pg_temp as $$
  select (select count(*) from org.organisation where type = 'smme' and not is_demo)::int,
         (select count(*) from org.organisation where type = 'smme' and not is_demo and research_consent_at is not null)::int,
         (select count(distinct a.org_id) from edif.assessment a join org.organisation o on o.id = a.org_id
           where a.status = 'completed' and o.research_consent_at is not null and not o.is_demo)::int
   where app.is_ega()
$$;

grant execute on function research.min_group(), research.edif_cohort(uuid, text, text, text), research.edif_by_region(uuid, text, text), research.coverage() to app_user;

-- ---------------------------------------------------------------------------
-- Roles and permissions
-- ---------------------------------------------------------------------------
insert into iam.permission (key, description, org_types) values
  ('content.write',   'Write and edit research and media content, and submit it for review', array['ega']),
  ('content.publish', 'Review content written by someone else, then publish or schedule it', array['ega']),
  ('research.analyse','Use the research analytics tools on anonymised, aggregated data', array['ega']);

insert into iam.role (key, org_type, name, description, org_id, is_system) values
  ('ega.editor',     'ega', 'Editor',     'Writes, reviews and publishes EGA Research and EGA Media content', null, true),
  ('ega.researcher', 'ega', 'Researcher', 'Analyses anonymised platform data and writes research content', null, true);

insert into iam.role_permission (role_id, permission_key)
select r.id, m.perm from iam.role r
  join (values
    ('ega.super_admin', 'content.write'), ('ega.super_admin', 'content.publish'), ('ega.super_admin', 'research.analyse'),
    ('ega.platform_admin', 'content.write'), ('ega.platform_admin', 'content.publish'),
    ('ega.editor', 'content.write'), ('ega.editor', 'content.publish'),
    ('ega.researcher', 'content.write'), ('ega.researcher', 'research.analyse'),
    ('ega.editor', 'org.profile.read'), ('ega.editor', 'org.members.read'),
    ('ega.researcher', 'org.profile.read'), ('ega.researcher', 'org.members.read')
  ) as m(role_key, perm) on m.role_key = r.key and r.org_id is null
on conflict do nothing;

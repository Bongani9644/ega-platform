-- EGA platform · migration 0003 · Business Passport and documents
--
-- The Business Passport is defined as data (sections and fields in config), so EGA can add
-- or change fields without code changes, and country-specific fields (such as B-BBEE for
-- South Africa) apply only to organisations in that country.
--
-- Every value and document carries a visibility tier:
--   public        anyone the SMME is shown to (supplier search, or any organisation it shares with)
--   platform      verified corporates, partners and funders, when the SMME is discoverable; or a 'platform' grant
--   shared        only organisations the SMME granted the 'shared' tier
--   confidential  only organisations the SMME granted the 'confidential' tier
-- The database decides visibility; the API logs every view of shared or confidential data.

create schema passport;
create schema doc;
grant usage on schema passport, doc to app_user;

-- ---------------------------------------------------------------------------
-- Passport definition (configuration)
-- ---------------------------------------------------------------------------
create table config.passport_section (
  key          text primary key,
  name         text not null,
  description  text not null default '',
  position     int not null,
  is_optional  boolean not null default false
);

create table config.passport_field (
  key           text primary key,
  section_key   text not null references config.passport_section(key),
  label         text not null,
  help          text not null default '',
  field_type    text not null check (field_type in ('text', 'longtext', 'integer', 'percent', 'select', 'date', 'url')),
  options       jsonb,                          -- for select: [{"value": "...", "label": "..."}]
  default_tier  text not null check (default_tier in ('public', 'platform', 'shared', 'confidential')),
  is_required   boolean not null default false, -- counts towards completeness
  country_code  char(2) references config.country(code), -- null = all countries
  framework_key text references config.regulatory_framework(key),
  position      int not null,
  check (field_type <> 'select' or options is not null)
);

create table config.document_category (
  key           text primary key,
  name          text not null,
  default_tier  text not null check (default_tier in ('public', 'platform', 'shared', 'confidential')),
  is_required   boolean not null default false, -- counts towards completeness
  has_expiry    boolean not null default false,
  country_code  char(2) references config.country(code),
  framework_key text references config.regulatory_framework(key),
  position      int not null
);

grant select on config.passport_section, config.passport_field, config.document_category to app_user;

-- ---------------------------------------------------------------------------
-- Visibility: which tiers of an organisation's Passport the current workspace may see
-- ---------------------------------------------------------------------------
create or replace function passport.viewer_tiers(p_subject uuid) returns text[]
language plpgsql stable security definer set search_path = org, consent, app, pg_temp as $$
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
grant execute on function passport.viewer_tiers(uuid) to app_user;

-- Organisations shown through supplier search (discoverable SMMEs, to verified corporates,
-- partners and funders) become readable at the organisation level as well.
drop policy organisation_read on org.organisation;
create policy organisation_read on org.organisation for select using (
  id = app.current_org_id()
  or app.is_ega()
  or created_by = app.current_user_id()
  or exists (select 1 from org.membership m where m.org_id = org.organisation.id and m.user_id = app.current_user_id())
  or cardinality(passport.viewer_tiers(org.organisation.id)) > 0
);

-- ---------------------------------------------------------------------------
-- Documents
-- ---------------------------------------------------------------------------
create table doc.document (
  id                   uuid primary key,          -- generated by the API, also used in the storage key
  org_id               uuid not null references org.organisation(id) on delete cascade,
  category_key         text not null references config.document_category(key),
  title                text not null,
  file_name            text not null,
  content_type         text not null,
  size_bytes           bigint not null check (size_bytes > 0),
  sha256               text not null,
  storage_key          text not null unique,
  tier                 text not null check (tier in ('public', 'platform', 'shared', 'confidential')),
  -- clean: scanned, no threat. not_scanned: no scanner configured; never shown to other organisations.
  scan_status          text not null check (scan_status in ('clean', 'not_scanned')),
  verification_status  text not null default 'unverified' check (verification_status in ('unverified', 'pending', 'verified', 'rejected')),
  expires_on           date,
  supersedes_id        uuid references doc.document(id),
  uploaded_by          uuid not null references iam."user"(id),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  deleted_at           timestamptz,
  deleted_by           uuid references iam."user"(id)
);
create index document_org on doc.document (org_id) where deleted_at is null;
create trigger document_touch before update on doc.document for each row execute function app.touch_updated_at();

alter table doc.document enable row level security;
create policy document_read on doc.document for select using (
  org_id = app.current_org_id()
  or app.is_ega()
  or (deleted_at is null and scan_status = 'clean' and tier = any (passport.viewer_tiers(org_id)))
);
create policy document_insert on doc.document for insert with check (org_id = app.current_org_id() and uploaded_by = app.current_user_id());
create policy document_update on doc.document for update using (org_id = app.current_org_id()) with check (org_id = app.current_org_id());

grant select, insert on doc.document to app_user;
grant update (title, tier, expires_on, deleted_at, deleted_by) on doc.document to app_user;

-- Verification of a document is EGA's decision, through this function only.
create or replace function doc.set_verification_status(p_document_id uuid, p_status text) returns void
language plpgsql security definer set search_path = doc, app, pg_temp as $$
declare v_org uuid;
begin
  select org_id into v_org from doc.document where id = p_document_id and deleted_at is null;
  if not found then raise exception 'document_not_found' using errcode = 'P0002'; end if;
  if p_status = 'pending' then
    if v_org <> app.current_org_id() and not app.is_ega() then raise exception 'not_allowed' using errcode = '42501'; end if;
  elsif p_status in ('verified', 'rejected', 'unverified') then
    if not app.is_ega() then raise exception 'not_allowed' using errcode = '42501'; end if;
  else
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  update doc.document set verification_status = p_status where id = p_document_id;
end $$;
grant execute on function doc.set_verification_status(uuid, text) to app_user;

alter table org.verification_case add column document_id uuid references doc.document(id) on delete cascade;
alter table org.verification_case add constraint document_case_has_document check (item <> 'document' or document_id is not null);

-- ---------------------------------------------------------------------------
-- Passport values
-- ---------------------------------------------------------------------------
create table passport.field_value (
  org_id                uuid not null references org.organisation(id) on delete cascade,
  field_key             text not null references config.passport_field(key),
  value                 jsonb not null,
  tier                  text not null check (tier in ('public', 'platform', 'shared', 'confidential')),
  evidence_document_id  uuid references doc.document(id) on delete set null,
  updated_by            uuid not null references iam."user"(id),
  updated_at            timestamptz not null default now(),
  primary key (org_id, field_key)
);

alter table passport.field_value enable row level security;
create policy field_value_read on passport.field_value for select using (
  org_id = app.current_org_id() or app.is_ega() or tier = any (passport.viewer_tiers(org_id))
);
create policy field_value_write on passport.field_value for all using (org_id = app.current_org_id()) with check (org_id = app.current_org_id());
grant select, insert, update, delete on passport.field_value to app_user;

-- Evidence must be one of the organisation's own documents.
create or replace function passport.check_evidence() returns trigger
language plpgsql security definer set search_path = doc, pg_temp as $$
begin
  if new.evidence_document_id is not null and not exists (
      select 1 from doc.document d where d.id = new.evidence_document_id and d.org_id = new.org_id and d.deleted_at is null) then
    raise exception 'evidence_not_own_document' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger field_value_evidence before insert or update on passport.field_value for each row execute function passport.check_evidence();

-- ---------------------------------------------------------------------------
-- Passport definition (reference data)
-- Labels are neutral and international unless the field is tied to a country.
-- ---------------------------------------------------------------------------
insert into config.passport_section (key, name, description, position, is_optional) values
  ('company',      'Company profile',        'Who you are and how big you are.', 1, false),
  ('ownership',    'Ownership',              'Optional. Share only what you are comfortable with; programmes that need it will ask.', 2, true),
  ('operations',   'Operations',             'Where and how you operate.', 3, false),
  ('products',     'Products and services',  'What you sell.', 4, false),
  ('financial',    'Financial profile',      'Confidential by default. Shown only to organisations you approve.', 5, false),
  ('capabilities', 'Capabilities',           'What you can do, and with what.', 6, false),
  ('supplier',     'Supplier capabilities',  'For buyers looking for suppliers.', 7, false),
  ('certifications','Certifications',        'Quality, safety and industry certifications.', 8, true),
  ('compliance',   'Compliance',             'Tax and regulatory status.', 9, false),
  ('technology',   'Technology',             'The systems you use to run the business.', 10, true),
  ('market',       'Market experience',      'Customers and markets you have served.', 11, true);

insert into config.passport_field (key, section_key, label, help, field_type, options, default_tier, is_required, country_code, framework_key, position) values
  ('company.description',        'company', 'What your business does', 'Two or three sentences.', 'longtext', null, 'public', true, null, null, 1),
  ('company.year_established',   'company', 'Year established', '', 'integer', null, 'platform', true, null, null, 2),
  ('company.employees_full_time','company', 'Full-time employees', '', 'integer', null, 'platform', true, null, null, 3),
  ('company.employees_part_time','company', 'Part-time employees', '', 'integer', null, 'platform', false, null, null, 4),
  ('company.town',               'company', 'Town or city', '', 'text', null, 'public', true, null, null, 5),
  ('company.physical_address',   'company', 'Physical address', '', 'longtext', null, 'shared', false, null, null, 6),

  ('ownership.structure',        'ownership', 'Ownership structure', 'For example: two shareholders, 60% and 40%.', 'longtext', null, 'confidential', false, null, null, 1),
  ('ownership.women_pct',        'ownership', 'Women ownership (%)', '', 'percent', null, 'confidential', false, null, null, 2),
  ('ownership.youth_pct',        'ownership', 'Youth ownership (%)', 'Owners aged 35 or younger.', 'percent', null, 'confidential', false, null, null, 3),
  ('ownership.black_pct',        'ownership', 'Black ownership (%)', 'As defined in the B-BBEE codes.', 'percent', null, 'confidential', false, 'ZA', 'za_bbbee', 4),

  ('operations.premises',        'operations', 'Premises', '', 'select',
     '[{"value":"owned","label":"Owned"},{"value":"rented","label":"Rented"},{"value":"home","label":"Home-based"},{"value":"shared","label":"Shared or incubator space"},{"value":"none","label":"No fixed premises"}]',
     'platform', true, null, null, 1),
  ('operations.regions_served',  'operations', 'Where you operate', 'Towns, regions or countries.', 'text', null, 'public', true, null, null, 2),
  ('operations.key_customers',   'operations', 'Main customer types', 'For example: mines, municipalities, retailers.', 'longtext', null, 'shared', false, null, null, 3),

  ('products.summary',           'products', 'Products and services', 'List what you sell.', 'longtext', null, 'public', true, null, null, 1),
  ('products.unique_value',      'products', 'What sets you apart', '', 'longtext', null, 'platform', false, null, null, 2),

  ('financial.turnover_band',    'financial', 'Annual turnover', 'Last full financial year.', 'select',
     '[{"value":"lt1m","label":"Under R1 million"},{"value":"1-5m","label":"R1m to R5m"},{"value":"5-10m","label":"R5m to R10m"},{"value":"10-50m","label":"R10m to R50m"},{"value":"gt50m","label":"Over R50 million"}]',
     'confidential', true, 'ZA', null, 1),
  ('financial.year_end',         'financial', 'Financial year end (month)', '', 'select',
     '[{"value":"01","label":"January"},{"value":"02","label":"February"},{"value":"03","label":"March"},{"value":"04","label":"April"},{"value":"05","label":"May"},{"value":"06","label":"June"},{"value":"07","label":"July"},{"value":"08","label":"August"},{"value":"09","label":"September"},{"value":"10","label":"October"},{"value":"11","label":"November"},{"value":"12","label":"December"}]',
     'confidential', false, null, null, 2),
  ('financial.statements',       'financial', 'Financial statements', '', 'select',
     '[{"value":"audited","label":"Audited"},{"value":"reviewed","label":"Independently reviewed"},{"value":"compiled","label":"Compiled by an accountant"},{"value":"management","label":"Management accounts only"},{"value":"none","label":"None yet"}]',
     'confidential', true, null, null, 3),
  ('financial.funding_need',     'financial', 'Funding you are looking for', 'Amount and purpose, if any.', 'longtext', null, 'shared', false, null, null, 4),

  ('capabilities.statement',     'capabilities', 'Capability statement', '', 'longtext', null, 'platform', true, null, null, 1),
  ('capabilities.equipment',     'capabilities', 'Key equipment and facilities', '', 'longtext', null, 'platform', false, null, null, 2),
  ('capabilities.capacity',      'capabilities', 'Monthly capacity', 'For example: 40 tonnes of steel work a month.', 'text', null, 'platform', false, null, null, 3),

  ('supplier.categories',        'supplier', 'Categories you supply', '', 'text', null, 'public', true, null, null, 1),
  ('supplier.lead_time',         'supplier', 'Typical lead time', '', 'text', null, 'platform', false, null, null, 2),
  ('supplier.past_contracts',    'supplier', 'Contracts delivered', 'Clients, value range and year. Only what you may disclose.', 'longtext', null, 'shared', false, null, null, 3),

  ('certifications.list',        'certifications', 'Certifications held', 'For example: ISO 9001:2015, with the certifying body.', 'longtext', null, 'public', false, null, null, 1),
  ('certifications.cidb_grade',  'certifications', 'CIDB grading', 'Construction Industry Development Board grade and class.', 'text', null, 'public', false, 'ZA', null, 2),

  ('compliance.tax_status',      'compliance', 'Tax compliance status', '', 'select',
     '[{"value":"compliant","label":"Compliant"},{"value":"in_progress","label":"Being resolved"},{"value":"not_registered","label":"Not yet registered"}]',
     'shared', true, null, null, 1),
  ('compliance.csd_number',      'compliance', 'Central Supplier Database number', 'Your MAAA number on the National Treasury CSD.', 'text', null, 'shared', false, 'ZA', null, 2),
  ('compliance.bbbee_level',     'compliance', 'B-BBEE status', '', 'select',
     '[{"value":"1","label":"Level 1"},{"value":"2","label":"Level 2"},{"value":"3","label":"Level 3"},{"value":"4","label":"Level 4"},{"value":"5","label":"Level 5"},{"value":"6","label":"Level 6"},{"value":"7","label":"Level 7"},{"value":"8","label":"Level 8"},{"value":"non_compliant","label":"Non-compliant"},{"value":"not_measured","label":"Not yet measured"}]',
     'platform', false, 'ZA', 'za_bbbee', 3),
  ('compliance.bbbee_expiry',    'compliance', 'B-BBEE certificate or affidavit expiry', '', 'date', null, 'platform', false, 'ZA', 'za_bbbee', 4),

  ('technology.systems',         'technology', 'Systems you use', 'For example: accounting, stock, quoting.', 'longtext', null, 'platform', false, null, null, 1),
  ('technology.website',         'technology', 'Online shop or ordering page', '', 'url', null, 'public', false, null, null, 2),

  ('market.markets',             'market', 'Markets served', '', 'longtext', null, 'public', false, null, null, 1),
  ('market.export',              'market', 'Export experience', '', 'select',
     '[{"value":"none","label":"None"},{"value":"regional","label":"Within the region"},{"value":"continental","label":"Across the continent"},{"value":"international","label":"International"}]',
     'platform', false, null, null, 2);

insert into config.document_category (key, name, default_tier, is_required, has_expiry, country_code, framework_key, position) values
  ('registration',       'Company registration documents', 'platform', true, false, null, null, 1),
  ('tax_compliance',     'Tax compliance status or certificate', 'shared', true, true, null, null, 2),
  ('bbbee',              'B-BBEE certificate or sworn affidavit', 'shared', false, true, 'ZA', 'za_bbbee', 3),
  ('bank_confirmation',  'Bank confirmation letter', 'confidential', false, true, null, null, 4),
  ('financial_statements','Financial statements', 'confidential', false, false, null, null, 5),
  ('director_id',        'Director or owner identity documents', 'confidential', false, true, null, null, 6),
  ('certification',      'Certification', 'public', false, true, null, null, 7),
  ('capability',         'Capability statement or company profile', 'platform', false, false, null, null, 8),
  ('other',              'Other', 'shared', false, false, null, null, 9);

-- New permission: reading other organisations' Passports (corporates, partners, funders).
insert into iam.permission (key, description, org_types) values
  ('passport.view_shared', 'View Passports and documents that SMMEs share with the organisation', array['corporate','partner','funder','ega']),
  ('documents.manage',     'Upload, change and delete the organisation''s documents', array['smme']);

insert into iam.role_permission (role_id, permission_key)
select r.id, p.key from iam.role r
  join (values
    ('smme.owner', 'documents.manage'), ('smme.member', 'documents.manage'),
    ('corporate.admin', 'passport.view_shared'), ('corporate.programme_manager', 'passport.view_shared'),
    ('corporate.reviewer', 'passport.view_shared'), ('corporate.buyer', 'passport.view_shared'),
    ('partner.admin', 'passport.view_shared'), ('partner.practitioner', 'passport.view_shared'),
    ('funder.admin', 'passport.view_shared'), ('funder.officer', 'passport.view_shared'),
    ('ega.super_admin', 'passport.view_shared'), ('ega.platform_admin', 'passport.view_shared'), ('ega.operations', 'passport.view_shared')
  ) as m(role_key, perm) on m.role_key = r.key and r.org_id is null
  join iam.permission p on p.key = m.perm;

-- ---------------------------------------------------------------------------
-- Directory of verified institutions (corporates, partners, funders), so an SMME can
-- choose who to share its Passport with. Shows names and types only.
-- ---------------------------------------------------------------------------
create or replace function org.directory(p_query text)
returns table (id uuid, name text, type text, is_demo boolean)
language sql stable security definer set search_path = org, app, pg_temp as $$
  select o.id, coalesce(o.trading_name, o.legal_name), o.type, o.is_demo
    from org.organisation o
   where app.current_org_id() is not null
     and o.type in ('corporate', 'partner', 'funder')
     and o.verification_status = 'verified'
     and o.id <> app.current_org_id()
     and (p_query = '' or o.legal_name ilike '%' || p_query || '%' or o.trading_name ilike '%' || p_query || '%')
   order by 2
   limit 25
$$;
grant execute on function org.directory(text) to app_user;

-- Names of the organisations the current workspace has a sharing relationship with
-- (either side of a grant, or a viewer in its access log), so lists can show names, not ids.
create or replace function consent.counterparty_names()
returns table (id uuid, name text, type text)
language sql stable security definer set search_path = org, consent, audit, app, pg_temp as $$
  select o.id, coalesce(o.trading_name, o.legal_name), o.type
    from org.organisation o
   where app.current_org_id() is not null
     and o.id in (
       select recipient_org_id from consent."grant" where grantor_org_id = app.current_org_id()
       union select grantor_org_id from consent."grant" where recipient_org_id = app.current_org_id()
       union select viewer_org_id from audit.data_access where subject_org_id = app.current_org_id()
     )
$$;
grant execute on function consent.counterparty_names() to app_user;

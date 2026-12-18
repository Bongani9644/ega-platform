-- EGA platform · migration 0001 · platform foundation
-- Identity, organisations, memberships, roles and permissions, consent grants,
-- verification, audit, and country configuration.
--
-- Tenant isolation: every request runs inside a transaction that sets
--   app.user_id, app.org_id and app.is_ega with set_config(..., true)
-- and then switches to the app_user role with SET LOCAL ROLE.
-- Row-level security policies below read those settings.

-- gen_random_uuid() is built into PostgreSQL 13+, so no extension is needed.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'app_user') then
    create role app_user nologin;
  end if;
end $$;

create schema if not exists app;
create schema if not exists config;
create schema if not exists iam;
create schema if not exists org;
create schema if not exists consent;
create schema if not exists audit;

grant usage on schema app, config, iam, org, consent, audit to app_user;

-- ---------------------------------------------------------------------------
-- Request context helpers
-- ---------------------------------------------------------------------------
create or replace function app.current_user_id() returns uuid
language sql stable as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create or replace function app.current_org_id() returns uuid
language sql stable as $$ select nullif(current_setting('app.org_id', true), '')::uuid $$;

create or replace function app.is_ega() returns boolean
language sql stable as $$ select coalesce(nullif(current_setting('app.is_ega', true), ''), 'false')::boolean $$;

create or replace function app.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;

-- ---------------------------------------------------------------------------
-- Configuration (country-neutral core; South African rules are data)
-- ---------------------------------------------------------------------------
create table config.country (
  code            char(2) primary key,
  name            text not null,
  currency_code   char(3) not null,
  default_locale  text not null,
  registration_number_pattern text,
  registration_number_example text,
  regions_label   text not null default 'Region',
  is_active       boolean not null default false
);

create table config.region (
  country_code char(2) not null references config.country(code),
  code         text not null,
  name         text not null,
  primary key (country_code, code)
);

create table config.regulatory_framework (
  key           text primary key,
  country_code  char(2) not null references config.country(code),
  name          text not null,
  description   text not null
);

create table config.industry (
  code        text primary key,
  name        text not null,
  parent_code text references config.industry(code)
);

create table config.feature_flag (
  key         text primary key,
  enabled     boolean not null default false,
  description text not null,
  updated_at  timestamptz not null default now()
);

grant select on all tables in schema config to app_user;

-- ---------------------------------------------------------------------------
-- Identity and access
-- ---------------------------------------------------------------------------
create table iam."user" (
  id           uuid primary key default gen_random_uuid(),
  external_id  text not null unique,            -- identity provider subject (Keycloak "sub")
  email        text not null,
  full_name    text not null default '',
  status       text not null default 'active' check (status in ('active', 'suspended', 'deleted')),
  is_demo      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index user_email_lower on iam."user" (lower(email));
create trigger user_touch before update on iam."user" for each row execute function app.touch_updated_at();

create table iam.permission (
  key         text primary key,                 -- e.g. org.members.manage
  description text not null,
  org_types   text[] not null                   -- organisation types the permission can apply to
);

create table iam.role (
  id          uuid primary key default gen_random_uuid(),
  key         text not null,                    -- e.g. smme.owner
  org_type    text not null check (org_type in ('smme', 'corporate', 'partner', 'funder', 'ega')),
  name        text not null,
  description text not null default '',
  org_id      uuid,                             -- null = system role; set = custom role of one organisation
  is_system   boolean not null default true,
  unique (key, org_id)
);

create table iam.role_permission (
  role_id        uuid not null references iam.role(id) on delete cascade,
  permission_key text not null references iam.permission(key) on delete cascade,
  primary key (role_id, permission_key)
);

-- ---------------------------------------------------------------------------
-- Organisations and memberships
-- ---------------------------------------------------------------------------
create table org.organisation (
  id                   uuid primary key default gen_random_uuid(),
  type                 text not null check (type in ('smme', 'corporate', 'partner', 'funder', 'ega')),
  legal_name           text not null,
  trading_name         text,
  legal_structure      text,
  registration_number  text,
  country_code         char(2) not null references config.country(code),
  region_code          text,
  industry_code        text references config.industry(code),
  website              text,
  verification_status  text not null default 'unverified'
                         check (verification_status in ('unverified', 'pending', 'verified', 'rejected')),
  is_discoverable      boolean not null default false,
  is_demo              boolean not null default false,
  created_by           uuid not null references iam."user"(id),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create trigger organisation_touch before update on org.organisation for each row execute function app.touch_updated_at();

alter table iam.role add constraint role_org_fk foreign key (org_id) references org.organisation(id) on delete cascade;

create table org.membership (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references org.organisation(id) on delete cascade,
  user_id     uuid not null references iam."user"(id) on delete cascade,
  role_id     uuid not null references iam.role(id),
  status      text not null default 'active' check (status in ('active', 'suspended')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (org_id, user_id)
);
create trigger membership_touch before update on org.membership for each row execute function app.touch_updated_at();

create table org.invitation (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references org.organisation(id) on delete cascade,
  email       text not null,
  role_id     uuid not null references iam.role(id),
  token_hash  text not null unique,             -- sha256 of the emailed token; the token itself is never stored
  invited_by  uuid not null references iam."user"(id),
  expires_at  timestamptz not null,
  accepted_at timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz not null default now()
);

create table org.verification_case (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references org.organisation(id) on delete cascade,
  item        text not null,                    -- e.g. organisation, registration_document
  status      text not null default 'open' check (status in ('open', 'info_requested', 'verified', 'rejected')),
  reason      text,
  decided_by  uuid references iam."user"(id),
  decided_at  timestamptz,
  created_at  timestamptz not null default now(),
  -- the brief: every decision needs a written reason
  constraint decision_needs_reason check (status = 'open' or (reason is not null and length(trim(reason)) >= 5))
);

-- ---------------------------------------------------------------------------
-- Consent and data sharing
-- ---------------------------------------------------------------------------
create table consent."grant" (
  id                uuid primary key default gen_random_uuid(),
  grantor_org_id    uuid not null references org.organisation(id) on delete cascade,
  recipient_org_id  uuid not null references org.organisation(id) on delete cascade,
  tiers             text[] not null check (tiers <@ array['platform', 'shared', 'confidential']::text[] and cardinality(tiers) > 0),
  purpose           text not null,
  lawful_basis      text not null check (lawful_basis in ('consent', 'contract', 'legitimate_interest')),
  source_type       text not null check (source_type in ('application', 'enrolment', 'engagement', 'direct')),
  source_id         uuid,
  expires_at        timestamptz,
  revoked_at        timestamptz,
  created_by        uuid not null references iam."user"(id),
  created_at        timestamptz not null default now(),
  check (grantor_org_id <> recipient_org_id)
);

create or replace function consent.has_active_grant(p_grantor uuid, p_recipient uuid, p_tier text) returns boolean
language sql stable security definer set search_path = consent, pg_temp as $$
  select exists (
    select 1 from consent."grant" g
    where g.grantor_org_id = p_grantor and g.recipient_org_id = p_recipient
      and p_tier = any (g.tiers) and g.revoked_at is null
      and (g.expires_at is null or g.expires_at > now())
  )
$$;

-- ---------------------------------------------------------------------------
-- Audit (append-only)
-- ---------------------------------------------------------------------------
create table audit.event (
  id             bigint generated always as identity primary key,
  occurred_at    timestamptz not null default now(),
  actor_user_id  uuid,
  actor_org_id   uuid,
  org_id         uuid,                          -- organisation the event belongs to, for visibility
  action         text not null,                 -- e.g. organisation.registered
  entity_type    text not null,
  entity_id      text,
  metadata       jsonb not null default '{}'::jsonb,
  request_id     text
);
create index event_org_time on audit.event (org_id, occurred_at desc);

create table audit.data_access (
  id              bigint generated always as identity primary key,
  occurred_at     timestamptz not null default now(),
  viewer_user_id  uuid not null,
  viewer_org_id   uuid not null,
  subject_org_id  uuid not null,
  tier            text not null,
  resource        text not null,
  purpose         text
);
create index data_access_subject on audit.data_access (subject_org_id, occurred_at desc);

create or replace function audit.block_changes() returns trigger
language plpgsql as $$ begin raise exception 'audit records are append-only'; end $$;
create trigger event_append_only before update or delete on audit.event for each row execute function audit.block_changes();
create trigger data_access_append_only before update or delete on audit.data_access for each row execute function audit.block_changes();

-- ---------------------------------------------------------------------------
-- Grants and row-level security
-- ---------------------------------------------------------------------------
grant select, insert on iam."user" to app_user;
grant update (full_name) on iam."user" to app_user;
grant select on iam.permission, iam.role, iam.role_permission to app_user;
grant insert, update, delete on iam.role, iam.role_permission to app_user;
grant select, insert on org.organisation to app_user;
-- Members may edit profile fields only. Type, country, verification status, demo flag and creator are not editable.
grant update (legal_name, trading_name, legal_structure, registration_number, region_code, industry_code, website, is_discoverable)
  on org.organisation to app_user;
grant select, insert, update, delete on org.membership to app_user;
grant select, insert, update on org.invitation to app_user;
grant select, insert, update on org.verification_case to app_user;
grant select, insert, update on consent."grant" to app_user;
grant select, insert on audit.event, audit.data_access to app_user;

alter table iam."user" enable row level security;
alter table iam.role enable row level security;
alter table org.organisation enable row level security;
alter table org.membership enable row level security;
alter table org.invitation enable row level security;
alter table org.verification_case enable row level security;
alter table consent."grant" enable row level security;
alter table audit.event enable row level security;
alter table audit.data_access enable row level security;

-- Users: yourself, colleagues in the current organisation, or EGA staff.
create policy user_read on iam."user" for select using (
  id = app.current_user_id()
  or app.is_ega()
  or exists (select 1 from org.membership m where m.user_id = iam."user".id and m.org_id = app.current_org_id())
);
create policy user_update_self on iam."user" for update using (id = app.current_user_id());

-- Roles: system roles for everyone; custom roles only inside their organisation.
create policy role_read on iam.role for select using (org_id is null or org_id = app.current_org_id() or app.is_ega());
create policy role_write on iam.role for all using (org_id = app.current_org_id()) with check (org_id = app.current_org_id() and is_system = false);

-- Organisations: your own, ones you belong to, ones that granted you access, ones you created, or EGA staff.
create policy organisation_read on org.organisation for select using (
  id = app.current_org_id()
  or app.is_ega()
  or created_by = app.current_user_id()
  or exists (select 1 from org.membership m where m.org_id = org.organisation.id and m.user_id = app.current_user_id())
  or consent.has_active_grant(org.organisation.id, app.current_org_id(), 'platform')
);
create policy organisation_insert on org.organisation for insert with check (created_by = app.current_user_id() and type <> 'ega');
create policy organisation_update on org.organisation for update using (id = app.current_org_id() or app.is_ega());

-- Memberships: inside the current organisation, your own memberships, or EGA staff.
create policy membership_read on org.membership for select using (
  org_id = app.current_org_id() or user_id = app.current_user_id() or app.is_ega()
);
create policy membership_write on org.membership for all using (org_id = app.current_org_id() or app.is_ega())
  with check (org_id = app.current_org_id() or app.is_ega());

create policy invitation_all on org.invitation for all using (org_id = app.current_org_id() or app.is_ega())
  with check (org_id = app.current_org_id() or app.is_ega());

create policy verification_read on org.verification_case for select using (org_id = app.current_org_id() or app.is_ega());
create policy verification_submit on org.verification_case for insert with check (org_id = app.current_org_id() and status = 'open');
create policy verification_decide on org.verification_case for update using (app.is_ega()) with check (app.is_ega());

-- Consent: the grantor manages grants; the recipient can see grants made to it.
create policy grant_read on consent."grant" for select using (
  grantor_org_id = app.current_org_id() or recipient_org_id = app.current_org_id() or app.is_ega()
);
create policy grant_insert on consent."grant" for insert with check (grantor_org_id = app.current_org_id());
create policy grant_revoke on consent."grant" for update using (grantor_org_id = app.current_org_id())
  with check (grantor_org_id = app.current_org_id());

-- Audit: write from any request; read your organisation's events, or EGA staff.
create policy event_insert on audit.event for insert with check (true);
create policy event_read on audit.event for select using (org_id = app.current_org_id() or app.is_ega());

-- Data access log: the business whose data was viewed can always see who viewed it.
create policy data_access_insert on audit.data_access for insert with check (viewer_org_id = app.current_org_id());
create policy data_access_read on audit.data_access for select using (
  subject_org_id = app.current_org_id() or viewer_org_id = app.current_org_id() or app.is_ega()
);

-- ---------------------------------------------------------------------------
-- Invitation acceptance runs with definer rights: the invitee is not yet a member,
-- so row-level security would otherwise hide the invitation from them.
-- ---------------------------------------------------------------------------
create or replace function org.accept_invitation(p_token_hash text, p_user_id uuid, p_email text)
returns uuid language plpgsql security definer set search_path = org, iam, pg_temp as $$
declare v_inv org.invitation; v_membership uuid;
begin
  select * into v_inv from org.invitation
   where token_hash = p_token_hash and accepted_at is null and revoked_at is null and expires_at > now()
   for update;
  if not found then raise exception 'invitation_invalid' using errcode = 'P0001'; end if;
  if lower(v_inv.email) <> lower(p_email) then raise exception 'invitation_email_mismatch' using errcode = 'P0001'; end if;
  insert into org.membership (org_id, user_id, role_id) values (v_inv.org_id, p_user_id, v_inv.role_id)
    on conflict (org_id, user_id) do update set role_id = excluded.role_id, status = 'active'
    returning id into v_membership;
  update org.invitation set accepted_at = now() where id = v_inv.id;
  return v_inv.org_id;
end $$;
grant execute on function org.accept_invitation(text, uuid, text) to app_user;
grant execute on function consent.has_active_grant(uuid, uuid, text) to app_user;
grant execute on all functions in schema app to app_user;

-- ---------------------------------------------------------------------------
-- Verification status changes go through this function, never a direct update:
-- an organisation may ask for review (pending); only EGA staff may verify or reject.
-- ---------------------------------------------------------------------------
create or replace function org.set_verification_status(p_org_id uuid, p_status text) returns void
language plpgsql security definer set search_path = org, app, pg_temp as $$
begin
  if p_status = 'pending' then
    if p_org_id <> app.current_org_id() and not app.is_ega() then raise exception 'not_allowed' using errcode = '42501'; end if;
  elsif p_status in ('verified', 'rejected', 'unverified') then
    if not app.is_ega() then raise exception 'not_allowed' using errcode = '42501'; end if;
  else
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  update org.organisation set verification_status = p_status where id = p_org_id;
end $$;
grant execute on function org.set_verification_status(uuid, text) to app_user;

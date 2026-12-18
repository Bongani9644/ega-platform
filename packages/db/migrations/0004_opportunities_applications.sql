-- EGA platform · migration 0004 · Opportunities, applications, messages and notifications
--
-- Opportunities are published by verified corporates, partners and funders. SMMEs apply with
-- their Business Passport: submitting an application creates a consent grant for exactly the
-- tiers the SMME agreed to share, so the provider sees what the SMME chose and nothing more.
-- Eligibility criteria are shown as guidance; they never block an application on their own.
-- Final decisions are made by people at the provider, with a reason when an application is unsuccessful.
-- Email goes into an outbox, so nothing is lost while no email provider is connected.

create schema opp;
create schema apply;
create schema notify;
grant usage on schema opp, apply, notify to app_user;

-- ---------------------------------------------------------------------------
-- Opportunities
-- ---------------------------------------------------------------------------
create table opp.opportunity (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references org.organisation(id) on delete cascade,
  kind                text not null check (kind in ('programme', 'procurement', 'funding', 'support')),
  title               text not null check (length(title) between 5 and 160),
  summary             text not null check (length(summary) between 10 and 400),
  description         text not null default '',
  benefits            text[] not null default '{}',
  -- Eligibility (guidance only). Empty arrays and nulls mean "any".
  region_codes        text[] not null default '{}',
  industry_codes      text[] not null default '{}',
  min_years_trading   int check (min_years_trading between 0 and 100),
  min_employees       int check (min_employees >= 0),
  max_employees       int check (max_employees >= 0),
  other_criteria      text not null default '',
  required_documents  text[] not null default '{}',            -- config.document_category keys
  questions           jsonb not null default '[]',            -- [{key, label, help, required}]
  share_tiers         text[] not null default array['platform', 'shared'],
  places              int check (places > 0),
  duration            text not null default '',
  cost_to_applicant   text not null default '',
  funding_note        text not null default '',
  selection_process   text not null default '',
  contact_email       text,
  opens_at            timestamptz,
  closes_at           timestamptz not null,
  status              text not null default 'draft' check (status in ('draft', 'published', 'closed', 'cancelled')),
  published_at        timestamptz,
  created_by          uuid not null references iam."user"(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (share_tiers <@ array['platform', 'shared', 'confidential'] and cardinality(share_tiers) > 0),
  check (max_employees is null or min_employees is null or max_employees >= min_employees),
  check (jsonb_typeof(questions) = 'array')
);
create index opportunity_published on opp.opportunity (closes_at) where status = 'published';
create trigger opportunity_touch before update on opp.opportunity for each row execute function app.touch_updated_at();

-- Only verified organisations may publish, and only corporates, partners and funders.
create or replace function opp.check_publish() returns trigger
language plpgsql security definer set search_path = org, pg_temp as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then
    if not exists (select 1 from org.organisation o where o.id = new.org_id and o.type in ('corporate', 'partner', 'funder') and o.verification_status = 'verified') then
      raise exception 'provider_not_verified' using errcode = '23514';
    end if;
    if new.closes_at <= now() then raise exception 'closing_date_passed' using errcode = '23514'; end if;
    new.published_at := coalesce(new.published_at, now());
  end if;
  return new;
end $$;
create trigger opportunity_publish before insert or update on opp.opportunity for each row execute function opp.check_publish();


create table opp.saved (
  org_id          uuid not null references org.organisation(id) on delete cascade,
  opportunity_id  uuid not null references opp.opportunity(id) on delete cascade,
  created_at      timestamptz not null default now(),
  primary key (org_id, opportunity_id)
);
alter table opp.saved enable row level security;
create policy saved_own on opp.saved for all using (org_id = app.current_org_id()) with check (org_id = app.current_org_id());
grant select, insert, delete on opp.saved to app_user;

-- ---------------------------------------------------------------------------
-- Applications
-- ---------------------------------------------------------------------------
create table apply.application (
  id                uuid primary key default gen_random_uuid(),
  opportunity_id    uuid not null references opp.opportunity(id) on delete cascade,
  org_id            uuid not null references org.organisation(id) on delete cascade,
  status            text not null default 'draft'
                    check (status in ('draft', 'submitted', 'under_review', 'shortlisted', 'successful', 'unsuccessful', 'withdrawn')),
  answers           jsonb not null default '{}',
  document_ids      uuid[] not null default '{}',
  consent_grant_id  uuid references consent."grant"(id),
  eligibility       jsonb,                 -- snapshot of the guidance checks at submission
  submitted_at      timestamptz,
  decided_at        timestamptz,
  decision_reason   text,
  created_by        uuid not null references iam."user"(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (opportunity_id, org_id),
  check (status <> 'unsuccessful' or length(coalesce(decision_reason, '')) >= 5)
);
create index application_opportunity on apply.application (opportunity_id) where status <> 'draft';
create trigger application_touch before update on apply.application for each row execute function app.touch_updated_at();

create table apply.status_history (
  id              bigint generated always as identity primary key,
  application_id  uuid not null references apply.application(id) on delete cascade,
  from_status     text,
  to_status       text not null,
  reason          text,
  changed_by      uuid not null references iam."user"(id),
  changed_by_org  uuid not null references org.organisation(id),
  changed_at      timestamptz not null default now()
);

-- Who may move an application to which status. The applicant drafts, submits and withdraws;
-- the provider reviews and decides. Final decisions cannot be reopened.
create or replace function apply.check_transition() returns trigger
language plpgsql security definer set search_path = apply, opp, app, pg_temp as $$
declare
  v_provider uuid;
  v_actor uuid := app.current_org_id();
begin
  select org_id into v_provider from opp.opportunity where id = new.opportunity_id;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'invalid_transition' using errcode = '23514'; end if;
    return new;
  end if;
  if new.org_id <> old.org_id or new.opportunity_id <> old.opportunity_id then
    raise exception 'immutable' using errcode = '23514';
  end if;
  if new.status = old.status then
    -- Content changes only while the applicant is still drafting.
    if (new.answers <> old.answers or new.document_ids <> old.document_ids) and (old.status <> 'draft' or v_actor <> old.org_id) then
      raise exception 'not_editable' using errcode = '23514';
    end if;
    return new;
  end if;
  if v_actor = old.org_id and (
       (old.status = 'draft' and new.status = 'submitted')
    or (old.status in ('draft', 'submitted', 'under_review', 'shortlisted') and new.status = 'withdrawn')) then
    null;
  elsif v_actor = v_provider and (
       (old.status = 'submitted' and new.status in ('under_review', 'shortlisted', 'successful', 'unsuccessful'))
    or (old.status = 'under_review' and new.status in ('shortlisted', 'successful', 'unsuccessful'))
    or (old.status = 'shortlisted' and new.status in ('under_review', 'successful', 'unsuccessful'))) then
    null;
  else
    raise exception 'invalid_transition' using errcode = '23514';
  end if;
  insert into apply.status_history (application_id, from_status, to_status, reason, changed_by, changed_by_org)
  values (new.id, old.status, new.status, new.decision_reason, app.current_user_id(), v_actor);
  return new;
end $$;
create trigger application_transition before insert or update on apply.application for each row execute function apply.check_transition();

alter table apply.application enable row level security;
alter table apply.status_history enable row level security;

create or replace function apply.is_provider(p_opportunity uuid) returns boolean
language sql stable security definer set search_path = opp, app, pg_temp as $$
  select exists (select 1 from opp.opportunity o where o.id = p_opportunity and o.org_id = app.current_org_id())
$$;
grant execute on function apply.is_provider(uuid) to app_user;

create policy application_read on apply.application for select using (
  org_id = app.current_org_id() or app.is_ega() or (status <> 'draft' and apply.is_provider(opportunity_id))
);
create policy application_insert on apply.application for insert with check (org_id = app.current_org_id() and created_by = app.current_user_id());
create policy application_update on apply.application for update using (
  org_id = app.current_org_id() or (status <> 'draft' and apply.is_provider(opportunity_id))
);
grant select, insert on apply.application to app_user;
grant update (status, answers, document_ids, consent_grant_id, eligibility, submitted_at, decided_at, decision_reason) on apply.application to app_user;

create policy history_read on apply.status_history for select using (
  exists (select 1 from apply.application a where a.id = application_id)  -- visible when the application is
);
grant select on apply.status_history to app_user;

-- Opportunity visibility (defined here because it refers to applications).
alter table opp.opportunity enable row level security;
create policy opportunity_read on opp.opportunity for select using (
  org_id = app.current_org_id() or app.is_ega()
  or (app.current_org_id() is not null and status in ('published', 'closed'))
  -- applicants keep seeing what they applied to, even after it is cancelled
  or exists (select 1 from apply.application a where a.opportunity_id = opp.opportunity.id and a.org_id = app.current_org_id())
);
create policy opportunity_write on opp.opportunity for all using (org_id = app.current_org_id()) with check (org_id = app.current_org_id());
grant select, insert, update on opp.opportunity to app_user;

-- Messages between the applicant and the provider's team, per application.
create table apply.message (
  id              uuid primary key default gen_random_uuid(),
  application_id  uuid not null references apply.application(id) on delete cascade,
  from_org_id     uuid not null references org.organisation(id),
  author_id       uuid not null references iam."user"(id),
  body            text not null check (length(body) between 1 and 4000),
  created_at      timestamptz not null default now()
);
alter table apply.message enable row level security;
create policy message_read on apply.message for select using (
  exists (select 1 from apply.application a where a.id = application_id)
);
create policy message_insert on apply.message for insert with check (
  from_org_id = app.current_org_id() and author_id = app.current_user_id()
  and exists (select 1 from apply.application a where a.id = application_id and a.status <> 'draft')
);
grant select, insert on apply.message to app_user;

-- ---------------------------------------------------------------------------
-- Notifications (in the platform) and the email outbox
-- ---------------------------------------------------------------------------
create table notify.notification (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references iam."user"(id) on delete cascade,
  org_id      uuid references org.organisation(id) on delete cascade,  -- the workspace it belongs to
  kind        text not null,
  title       text not null,
  body        text not null default '',
  link        text,                                                      -- path inside the web app
  dedupe_key  text,                                                      -- stops repeated reminders
  read_at     timestamptz,
  created_at  timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index notification_unread on notify.notification (user_id, created_at desc) where read_at is null;
alter table notify.notification enable row level security;
create policy notification_own on notify.notification for select using (user_id = app.current_user_id());
create policy notification_mark on notify.notification for update using (user_id = app.current_user_id()) with check (user_id = app.current_user_id());
grant select on notify.notification to app_user;
grant update (read_at) on notify.notification to app_user;
-- Notifications are created only through notify.send(), which also queues the email.

-- Email waiting to be sent. Holds message bodies (which can contain one-time links), so the API's
-- request role cannot read it; only the dispatcher (owner connection) and the counts function can.
create table notify.email_outbox (
  id          uuid primary key default gen_random_uuid(),
  to_email    text not null,
  subject     text not null,
  body_text   text not null,
  kind        text not null,
  status      text not null default 'queued' check (status in ('queued', 'sent', 'failed')),
  attempts    int not null default 0,
  last_error  text,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz
);
create index outbox_queued on notify.email_outbox (created_at) where status = 'queued';

create or replace function notify.queue_email(p_to text, p_subject text, p_body text, p_kind text) returns void
language sql security definer set search_path = notify, pg_temp as $$
  insert into notify.email_outbox (to_email, subject, body_text, kind) values (lower(p_to), p_subject, p_body, p_kind)
$$;
grant execute on function notify.queue_email(text, text, text, text) to app_user;

/**
 * Notifies every active member of an organisation who holds one of the given permissions
 * (or every member, when none are given): one notification in the platform and one queued email each.
 */
create or replace function notify.send(
  p_org uuid, p_permissions text[], p_kind text, p_title text, p_body text, p_link text, p_dedupe text default null
) returns int
language plpgsql security definer set search_path = notify, org, iam, pg_temp as $$
declare
  r record;
  n int := 0;
begin
  for r in
    select distinct u.id, u.email from org.membership m join iam."user" u on u.id = m.user_id
     where m.org_id = p_org and m.status = 'active' and u.status = 'active'
       and (cardinality(coalesce(p_permissions, '{}')) = 0 or exists (
            select 1 from iam.role_permission rp where rp.role_id = m.role_id and rp.permission_key = any (p_permissions)))
  loop
    insert into notify.notification (user_id, org_id, kind, title, body, link, dedupe_key)
    values (r.id, p_org, p_kind, p_title, p_body, p_link, p_dedupe)
    on conflict (user_id, dedupe_key) do nothing;
    if found then
      insert into notify.email_outbox (to_email, subject, body_text, kind)
      values (r.email, p_title, p_body || coalesce(E'\n\nOpen EGA Connect: {{APP_URL}}' || p_link, ''), p_kind);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
grant execute on function notify.send(uuid, text[], text, text, text, text, text) to app_user;

create or replace function notify.outbox_counts()
returns table (status text, n bigint, oldest timestamptz)
language sql stable security definer set search_path = notify, app, pg_temp as $$
  select status, count(*), min(created_at) from notify.email_outbox where app.is_ega() group by status
$$;
grant execute on function notify.outbox_counts() to app_user;

-- ---------------------------------------------------------------------------
-- Permissions: partners review applications to their support opportunities; SMME members can
-- prepare applications (only owners can submit, since submitting shares data).
-- ---------------------------------------------------------------------------
insert into iam.permission (key, description, org_types) values
  ('applications.prepare', 'Start and edit draft applications', array['smme']);
update iam.permission set org_types = array['corporate', 'partner', 'funder'] where key = 'applications.review';

insert into iam.role_permission (role_id, permission_key)
select r.id, m.perm from iam.role r
  join (values ('smme.owner', 'applications.prepare'), ('smme.member', 'applications.prepare'),
               ('partner.admin', 'applications.review'), ('partner.practitioner', 'applications.review')) as m(role_key, perm)
    on m.role_key = r.key and r.org_id is null
on conflict do nothing;
-- smme.member could submit in 0002; submitting shares the Passport, which is the owner's decision.
delete from iam.role_permission where permission_key = 'applications.submit'
   and role_id = (select id from iam.role where key = 'smme.member' and org_id is null);

-- Ends a grant now (p_at null) or at a set time. Either side of the grant may end it: the SMME
-- by withdrawing, the provider when an opportunity is cancelled or an application is decided.
-- A provider can only bring the end date forward, never extend access.
create or replace function consent.end_grant(p_grant uuid, p_at timestamptz) returns void
language plpgsql security definer set search_path = consent, app, pg_temp as $$
declare g consent."grant";
begin
  select * into g from consent."grant" where id = p_grant;
  if not found then return; end if;
  if app.current_org_id() not in (g.grantor_org_id, g.recipient_org_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_at is null or p_at <= now() then
    update consent."grant" set revoked_at = coalesce(revoked_at, now()) where id = p_grant;
  else
    update consent."grant" set expires_at = least(coalesce(expires_at, p_at), p_at) where id = p_grant and revoked_at is null;
  end if;
end $$;
grant execute on function consent.end_grant(uuid, timestamptz) to app_user;

-- Organisations that publish opportunities are shown as providers to everyone signed in,
-- the same as on the public website.
create or replace function opp.has_listing(p_org uuid) returns boolean
language sql stable security definer set search_path = opp, pg_temp as $$
  select exists (select 1 from opp.opportunity where org_id = p_org and status in ('published', 'closed'))
$$;
grant execute on function opp.has_listing(uuid) to app_user;

drop policy organisation_read on org.organisation;
create policy organisation_read on org.organisation for select using (
  id = app.current_org_id()
  or app.is_ega()
  or created_by = app.current_user_id()
  or exists (select 1 from org.membership m where m.org_id = org.organisation.id and m.user_id = app.current_user_id())
  or cardinality(passport.viewer_tiers(org.organisation.id)) > 0
  or (app.current_org_id() is not null and opp.has_listing(org.organisation.id))
  -- providers see the SMMEs that applied to them, including after sharing ends
  or exists (select 1 from apply.application a where a.org_id = org.organisation.id and a.status <> 'draft' and apply.is_provider(a.opportunity_id))
);

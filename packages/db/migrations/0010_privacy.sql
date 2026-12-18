-- EGA platform · migration 0010 · Privacy requests (POPIA and GDPR) and erasure
--
-- Organisations and people can see and download what EGA Connect holds about them at any time.
-- Requests to correct, to object to processing, or to delete go to EGA's Information Officer, who
-- must answer within 30 days. Erasure removes or de-identifies the organisation's data. The audit
-- trail, the access log and records EGA must keep by law are retained; they then refer only to a
-- closed, renamed organisation. De-identified scores may remain in aggregate figures, which never
-- identify a business.

create schema privacy;
grant usage on schema privacy to app_user;

alter table org.organisation add column closed_at timestamptz;

create table privacy.request (
  id            uuid primary key default gen_random_uuid(),
  scope         text not null check (scope in ('organisation', 'personal')),
  org_id        uuid references org.organisation(id) on delete set null,
  user_id       uuid not null references iam."user"(id),
  kind          text not null check (kind in ('correction', 'objection', 'deletion', 'other')),
  details       text not null check (length(details) between 10 and 4000),
  status        text not null default 'received' check (status in ('received', 'in_progress', 'completed', 'declined')),
  response      text not null default '' check (length(response) <= 4000),
  due_on        date not null default (current_date + 30),
  handled_by    uuid references iam."user"(id),
  created_at    timestamptz not null default now(),
  completed_at  timestamptz,
  check (scope = 'personal' or org_id is not null),
  check (status not in ('completed', 'declined') or length(response) >= 10)
);
create index request_open on privacy.request (status, due_on) where status in ('received', 'in_progress');

create or replace function privacy.can_manage() returns boolean
language sql stable security definer set search_path = iam, org, app, pg_temp as $$
  select app.is_ega() and exists (
    select 1 from org.membership m join iam.role_permission rp on rp.role_id = m.role_id
     where m.user_id = app.current_user_id() and m.org_id = app.current_org_id() and rp.permission_key = 'admin.privacy.manage')
$$;
grant execute on function privacy.can_manage() to app_user;

alter table privacy.request enable row level security;
create policy request_read on privacy.request for select using (
  user_id = app.current_user_id() or (scope = 'organisation' and org_id = app.current_org_id()) or privacy.can_manage());
create policy request_insert on privacy.request for insert with check (
  user_id = app.current_user_id() and (scope = 'personal' or org_id = app.current_org_id()));
create policy request_update on privacy.request for update using (privacy.can_manage());
grant select, insert on privacy.request to app_user;
grant update (status, response, handled_by, completed_at) on privacy.request to app_user;

-- Decisions are final.
create or replace function privacy.request_rules() returns trigger
language plpgsql as $$
begin
  if old.status in ('completed', 'declined') then raise exception 'request_closed' using errcode = '23514'; end if;
  if new.status in ('completed', 'declined') then new.completed_at := now(); end if;
  new.handled_by := app.current_user_id();
  return new;
end $$;
create trigger request_rules before update on privacy.request for each row execute function privacy.request_rules();

-- Applications keep their content once submitted, except when an erasure removes it.
create or replace function apply.check_transition() returns trigger
language plpgsql security definer set search_path = apply, opp, app, privacy, pg_temp as $$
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
    -- Content changes only while the applicant is still drafting, or when EGA's Information Officer erases it.
    if current_setting('privacy.erasing', true) = 'on' and privacy.can_manage() then return new; end if;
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

-- Erase an organisation's data. Returns the storage keys of the files to delete.
-- Only the Information Officer (or a super administrator), for an organisation with an open deletion request.
create or replace function privacy.erase_organisation(p_request uuid) returns table (storage_key text)
language plpgsql security definer set search_path = privacy, org, passport, doc, consent, supplier, engage, edif, opp, apply, notify, prog, app, pg_temp as $$
declare
  v_org uuid;
  v_label text;
begin
  if not privacy.can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;
  select r.org_id into v_org from privacy.request r
   where r.id = p_request and r.scope = 'organisation' and r.kind = 'deletion' and r.status in ('received', 'in_progress');
  if v_org is null then raise exception 'no_open_deletion_request' using errcode = '23514'; end if;
  if (select type from org.organisation where id = v_org) = 'ega' then raise exception 'not_allowed' using errcode = '42501'; end if;
  v_label := 'Closed organisation ' || left(v_org::text, 8);

  -- Sharing ends and nothing more can be found or requested.
  update consent."grant" set revoked_at = now() where (grantor_org_id = v_org or recipient_org_id = v_org) and revoked_at is null;
  update consent.access_request set status = 'withdrawn', decided_at = now() where (smme_org_id = v_org or requester_org_id = v_org) and status = 'requested';
  delete from supplier.shortlist where smme_org_id = v_org or org_id = v_org;
  update engage.engagement set status = 'cancelled', closed_reason = 'The organisation closed its account.', closed_at = now()
   where (smme_org_id = v_org or partner_org_id = v_org) and status in ('proposed', 'requested', 'active');
  delete from engage.partner_profile where org_id = v_org;
  delete from funding.funder_profile where org_id = v_org;
  delete from opp.saved where org_id = v_org;

  perform set_config('privacy.erasing', 'on', true);
  -- Passport answers and documents.
  delete from passport.field_value where org_id = v_org;
  return query select d.storage_key from doc.document d where d.org_id = v_org;
  update edif.response r set note = '', document_ids = '{}' from edif.assessment a where a.id = r.assessment_id and a.org_id = v_org;
  update apply.application set answers = '{}'::jsonb, document_ids = '{}' where org_id = v_org;
  delete from doc.document where org_id = v_org;

  -- The organisation record stays only as a de-identified shell, so retained records still make sense.
  delete from notify.notification where org_id = v_org;
  delete from org.invitation where org_id = v_org;
  delete from org.membership where org_id = v_org;
  update org.organisation set legal_name = v_label, trading_name = null, registration_number = null, website = null, region_code = null,
         is_discoverable = false, show_edif_in_search = false, research_consent_at = null, closed_at = now()
   where id = v_org;
  perform set_config('privacy.erasing', 'off', true);
end $$;
grant execute on function privacy.erase_organisation(uuid) to app_user;

-- Erase a person's account: memberships end and their name and email are removed.
-- Refused while they are the only person who can manage members of an organisation.
create or replace function privacy.erase_person(p_request uuid) returns void
language plpgsql security definer set search_path = privacy, org, iam, notify, app, pg_temp as $$
declare
  v_user uuid;
begin
  if not privacy.can_manage() then raise exception 'not_allowed' using errcode = '42501'; end if;
  select r.user_id into v_user from privacy.request r
   where r.id = p_request and r.scope = 'personal' and r.kind = 'deletion' and r.status in ('received', 'in_progress');
  if v_user is null then raise exception 'no_open_deletion_request' using errcode = '23514'; end if;
  if exists (
    select 1 from org.membership m join iam.role_permission rp on rp.role_id = m.role_id and rp.permission_key = 'org.members.manage'
     join org.organisation o on o.id = m.org_id and o.closed_at is null
     where m.user_id = v_user
       and not exists (select 1 from org.membership m2 join iam.role_permission rp2 on rp2.role_id = m2.role_id and rp2.permission_key = 'org.members.manage'
                        where m2.org_id = m.org_id and m2.user_id <> v_user and m2.status = 'active')) then
    raise exception 'last_manager' using errcode = '23514';
  end if;
  delete from notify.notification where user_id = v_user;
  delete from org.membership where user_id = v_user;
  update iam."user" set email = 'deleted-' || id || '@deleted.invalid', full_name = 'Deleted user', status = 'deleted',
         external_id = 'deleted:' || id where id = v_user;
end $$;
grant execute on function privacy.erase_person(uuid) to app_user;

-- Closed organisations cannot be used as workspaces.
create or replace function org.is_open(p_org uuid) returns boolean
language sql stable security definer set search_path = org, pg_temp as $$ select exists (select 1 from org.organisation where id = p_org and closed_at is null) $$;
grant execute on function org.is_open(uuid) to app_user;

insert into iam.permission (key, description, org_types) values
  ('privacy.request', 'Ask EGA to correct or delete the organisation''s data', array['smme', 'corporate', 'partner', 'funder'])
on conflict do nothing;
insert into iam.role_permission (role_id, permission_key)
select r.id, 'privacy.request' from iam.role r where r.org_id is null and r.key in ('smme.owner', 'corporate.admin', 'partner.admin', 'funder.admin')
on conflict do nothing;

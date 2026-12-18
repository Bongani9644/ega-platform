-- EGA platform · migration 0002 · reference data
-- Countries, regions, frameworks, industries, feature flags, permissions and system roles.
-- This is configuration, not demonstration data: it ships to every environment.

insert into config.country (code, name, currency_code, default_locale, registration_number_pattern, registration_number_example, regions_label, is_active) values
  ('ZA', 'South Africa', 'ZAR', 'en-ZA', '^\d{4}/\d{6}/\d{2}$', '2019/123456/07', 'Province', true),
  ('BW', 'Botswana',     'BWP', 'en-BW', null, null, 'District', false),
  ('NA', 'Namibia',      'NAD', 'en-NA', null, null, 'Region',   false),
  ('ZM', 'Zambia',       'ZMW', 'en-ZM', null, null, 'Province', false),
  ('ZW', 'Zimbabwe',     'ZWG', 'en-ZW', null, null, 'Province', false),
  ('KE', 'Kenya',        'KES', 'en-KE', null, null, 'County',   false),
  ('NG', 'Nigeria',      'NGN', 'en-NG', null, null, 'State',    false),
  ('GH', 'Ghana',        'GHS', 'en-GH', null, null, 'Region',   false);

insert into config.region (country_code, code, name) values
  ('ZA', 'EC', 'Eastern Cape'), ('ZA', 'FS', 'Free State'), ('ZA', 'GP', 'Gauteng'),
  ('ZA', 'KZN', 'KwaZulu-Natal'), ('ZA', 'LP', 'Limpopo'), ('ZA', 'MP', 'Mpumalanga'),
  ('ZA', 'NC', 'Northern Cape'), ('ZA', 'NW', 'North West'), ('ZA', 'WC', 'Western Cape');

-- South African rules are a framework switched on per country, never assumed elsewhere.
insert into config.regulatory_framework (key, country_code, name, description) values
  ('za_bbbee', 'ZA', 'B-BBEE', 'Broad-Based Black Economic Empowerment levels, certificates and ESD reporting. Applies to South African records and programmes only.');

insert into config.industry (code, name, parent_code) values
  ('agri', 'Agriculture, forestry and fishing', null),
  ('mining', 'Mining and quarrying', null),
  ('mfg', 'Manufacturing', null),
  ('mfg.metal', 'Fabricated metal products', 'mfg'),
  ('mfg.food', 'Food and beverage manufacturing', 'mfg'),
  ('construction', 'Construction', null),
  ('retail', 'Wholesale and retail trade', null),
  ('transport', 'Transport and logistics', null),
  ('ict', 'Information and communication technology', null),
  ('finance', 'Financial services', null),
  ('prof', 'Professional, scientific and technical services', null),
  ('tourism', 'Tourism and hospitality', null),
  ('health', 'Health and social services', null),
  ('creative', 'Creative industries', null),
  ('other', 'Other services', null);

-- Paid features and external services stay off until configured and verified.
insert into config.feature_flag (key, enabled, description) values
  ('payments', false, 'Paid plans and online payments. Off until a payment provider is configured and a test transaction passes.'),
  ('sms', false, 'SMS notifications. Off until an SMS provider is configured.'),
  ('whatsapp', false, 'WhatsApp notifications. Off until the provider and templates are approved.'),
  ('ai_assistance', false, 'AI suggestions. Off until a model provider and data-processing agreement are in place.'),
  ('external_registration_check', false, 'Automated business registration checks. Off until provider access is granted.');

-- ---------------------------------------------------------------------------
-- Permission catalogue
-- ---------------------------------------------------------------------------
insert into iam.permission (key, description, org_types) values
  ('org.profile.read',          'View the organisation profile',                      array['smme','corporate','partner','funder','ega']),
  ('org.profile.update',        'Edit the organisation profile',                      array['smme','corporate','partner','funder','ega']),
  ('org.members.read',          'See who belongs to the organisation',                array['smme','corporate','partner','funder','ega']),
  ('org.members.manage',        'Invite, change and remove members',                  array['smme','corporate','partner','funder','ega']),
  ('org.roles.manage',          'Create and edit custom roles',                       array['smme','corporate','partner','funder']),
  ('org.billing.manage',        'Manage subscription and billing',                    array['smme','corporate','partner','funder']),
  ('org.audit.read',            'Read the organisation''s audit log',                 array['smme','corporate','partner','funder']),
  ('org.verification.submit',   'Submit the organisation for verification',           array['smme','corporate','partner','funder']),
  ('consent.grants.manage',     'Grant and withdraw access to the organisation''s data', array['smme']),
  ('passport.edit',             'Edit the Business Passport',                         array['smme']),
  ('assessment.take',           'Complete EDIF self-assessments',                     array['smme']),
  ('applications.submit',       'Submit and withdraw applications',                   array['smme']),
  ('opportunities.publish',     'Publish opportunities',                              array['corporate','partner','funder']),
  ('programmes.manage',         'Create and run programmes',                          array['corporate']),
  ('applications.review',       'Review applications',                                array['corporate','funder']),
  ('interventions.record',      'Record interventions for assigned businesses',       array['partner']),
  ('admin.organisations.read',  'See all organisations',                              array['ega']),
  ('admin.verification.decide', 'Verify or reject organisations and documents',       array['ega']),
  ('admin.users.manage',        'Manage user accounts across the platform',           array['ega']),
  ('admin.config.manage',       'Change platform configuration and feature flags',    array['ega']),
  ('admin.audit.read',          'Read the platform audit log',                        array['ega']),
  ('admin.privacy.manage',      'Handle data subject requests and consent records',   array['ega']);

-- ---------------------------------------------------------------------------
-- System roles (the Section 7 matrix of the architecture plan)
-- ---------------------------------------------------------------------------
create temporary table seed_role (key text, org_type text, name text, description text, perms text[]);
insert into seed_role values
  ('smme.owner', 'smme', 'Owner', 'Full control, including data sharing',
     array['org.profile.read','org.profile.update','org.members.read','org.members.manage','org.roles.manage','org.billing.manage','org.audit.read','org.verification.submit','consent.grants.manage','passport.edit','assessment.take','applications.submit']),
  ('smme.member', 'smme', 'Member', 'Can edit and apply; cannot share data',
     array['org.profile.read','org.profile.update','org.members.read','passport.edit','assessment.take','applications.submit']),
  ('smme.readonly', 'smme', 'Read-only', 'Can view only',
     array['org.profile.read','org.members.read']),
  ('corporate.admin', 'corporate', 'Organisation admin', 'Manages the corporate workspace',
     array['org.profile.read','org.profile.update','org.members.read','org.members.manage','org.roles.manage','org.billing.manage','org.audit.read','org.verification.submit','opportunities.publish','programmes.manage','applications.review']),
  ('corporate.programme_manager', 'corporate', 'Programme manager', 'Runs programmes and selects beneficiaries',
     array['org.profile.read','org.members.read','opportunities.publish','programmes.manage','applications.review']),
  ('corporate.reviewer', 'corporate', 'Reviewer', 'Reviews assigned applications',
     array['org.profile.read','applications.review']),
  ('corporate.buyer', 'corporate', 'Procurement buyer', 'Publishes procurement opportunities',
     array['org.profile.read','org.members.read','opportunities.publish']),
  ('corporate.executive', 'corporate', 'Executive viewer', 'Reads dashboards and reports',
     array['org.profile.read','org.members.read','org.audit.read']),
  ('partner.admin', 'partner', 'Partner admin', 'Manages the partner workspace',
     array['org.profile.read','org.profile.update','org.members.read','org.members.manage','org.billing.manage','org.audit.read','org.verification.submit','opportunities.publish','interventions.record']),
  ('partner.practitioner', 'partner', 'Practitioner', 'Advises, mentors or trains assigned businesses',
     array['org.profile.read','org.members.read','interventions.record']),
  ('funder.admin', 'funder', 'Funder admin', 'Manages the funder workspace',
     array['org.profile.read','org.profile.update','org.members.read','org.members.manage','org.billing.manage','org.audit.read','org.verification.submit','opportunities.publish','applications.review']),
  ('funder.officer', 'funder', 'Funding officer', 'Publishes funding and reviews applications',
     array['org.profile.read','org.members.read','opportunities.publish','applications.review']),
  ('ega.super_admin', 'ega', 'Super administrator', 'Platform-wide authority; elevated actions are logged',
     array['org.profile.read','org.profile.update','org.members.read','org.members.manage','admin.organisations.read','admin.verification.decide','admin.users.manage','admin.config.manage','admin.audit.read','admin.privacy.manage']),
  ('ega.platform_admin', 'ega', 'Platform administrator', 'Users, organisations and configuration',
     array['org.profile.read','org.members.read','admin.organisations.read','admin.users.manage','admin.config.manage','admin.audit.read']),
  ('ega.operations', 'ega', 'Operations and verification officer', 'Verifies organisations and documents',
     array['org.profile.read','org.members.read','admin.organisations.read','admin.verification.decide']),
  ('ega.information_officer', 'ega', 'Information Officer', 'Privacy requests and consent records',
     array['org.profile.read','org.members.read','admin.organisations.read','admin.audit.read','admin.privacy.manage']),
  ('ega.auditor', 'ega', 'Auditor', 'Read-only access to the audit log',
     array['org.profile.read','admin.audit.read']);

insert into iam.role (key, org_type, name, description, org_id, is_system)
  select key, org_type, name, description, null, true from seed_role;

insert into iam.role_permission (role_id, permission_key)
  select r.id, unnest(s.perms) from seed_role s join iam.role r on r.key = s.key and r.org_id is null;

drop table seed_role;

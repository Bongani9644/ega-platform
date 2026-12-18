// End-to-end walk-through in a real browser against a running stack (mock-idp, API, web).
// Usage: node e2e/walkthrough.mjs <adminInvitationToken> [screenshotDir]
// Covers: registration, onboarding, Business Passport, documents, verification by EGA with a reason,
// the MFA rule for corporate workspaces, sharing, viewing a shared Passport, the access log and switching workspaces.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const adminToken = process.argv[2];
const shots = process.argv[3] ?? '/tmp/ega-shots';
mkdirSync(shots, { recursive: true });
const pdf = fileURLToPath(new URL('./sample-registration.pdf', import.meta.url));
const run = Date.now().toString(36);

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'chrome' });
const step = (m) => console.log(`✔ ${m}`);
const shot = (page, name) => page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });

async function signIn(page, { email, name, otp = false, register = false, returnTo = '/app' }) {
  await page.goto(`${WEB}/auth/login?returnTo=${encodeURIComponent(returnTo)}${register ? '&register=1' : ''}`);
  await page.fill('#email', email);
  if (name) await page.fill('#name', name);
  if (otp) await page.check('input[name=otp]');
  await page.click('button[type=submit]');
  await page.waitForURL((u) => u.origin === WEB, { waitUntil: 'commit' });
}
async function expectText(page, text) {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout: 10000 });
}
let last;
async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept()); // confirm prompts
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) last = page; });
  return page;
}

try {
  // ------------------------------------------------------------------ public
  const visitor = await newPage();
  await visitor.goto(WEB);
  await expectText(visitor, 'Building Businesses');
  await shot(visitor, '01-home');
  await visitor.goto(`${WEB}/sign-in`);
  await shot(visitor, '02-sign-in');
  step('public pages');

  // ------------------------------------------------------------------ SMME owner registers
  const smme = await newPage();
  await signIn(smme, { email: `owner-${run}@smme.test`, name: 'Lerato Owner', register: true, returnTo: '/app/new-organisation' });
  await expectText(smme, 'Register your organisation');
  await smme.fill('#legalName', `Sample Steelworks ${run} (Pty) Ltd`);
  await smme.fill('#registrationNumber', '12345');
  await smme.selectOption('#regionCode', 'GP');
  await smme.selectOption('#industryCode', 'mfg.metal');
  await shot(smme, '03-register-organisation');
  await smme.click('button:has-text("Register organisation")');
  await expectText(smme, 'Use the format 2019/123456/07');
  await smme.fill('#registrationNumber', '2021/555555/07');
  await smme.click('button:has-text("Register organisation")');
  await smme.waitForURL(/\/app\/w\/[0-9a-f-]+$/, { waitUntil: 'commit' });
  const smmeBase = smme.url();
  const smmeId = smmeBase.split('/').pop();
  await expectText(smme, 'Business Passport');
  await shot(smme, '04-smme-dashboard');
  step('SMME registration and onboarding, with a validation message');

  // ------------------------------------------------------------------ Business Passport
  await smme.goto(`${smmeBase}/passport`);
  await smme.fill('#v-company\\.description', 'Steel fabrication and installation for mines and construction sites.');
  await smme.fill('#v-company\\.year_established', '2021');
  await smme.fill('#v-company\\.employees_full_time', '14');
  await smme.fill('#v-company\\.town', 'Germiston');
  await smme.fill('#v-company\\.physical_address', '12 Sample Street, Germiston');
  await smme.click('button:has-text("Save section")');
  await expectText(smme, 'Section saved.');
  await smme.goto(`${smmeBase}/passport?section=financial`);
  await smme.selectOption('#v-financial\\.turnover_band', '5-10m');
  await smme.selectOption('#v-financial\\.statements', 'reviewed');
  await smme.click('button:has-text("Save section")');
  await expectText(smme, 'Section saved.');
  await smme.goto(`${smmeBase}/passport?section=company`);
  await shot(smme, '05-passport-company');
  await smme.goto(`${smmeBase}/passport?section=company&as=public`);
  await expectText(smme, 'Germiston');
  if (await smme.getByText('12 Sample Street').count()) throw new Error('shared address visible in public preview');
  await shot(smme, '06-passport-preview-public');
  step('Business Passport editing, defaults and public preview');

  // ------------------------------------------------------------------ documents
  await smme.goto(`${smmeBase}/documents`);
  await smme.selectOption('#categoryKey', 'registration');
  await smme.setInputFiles('#file', pdf);
  await smme.click('button:has-text("Upload")');
  await expectText(smme, 'Uploaded sample-registration.pdf');
  await smme.selectOption('#categoryKey', 'bank_confirmation');
  await smme.setInputFiles('#file', pdf);
  await smme.fill('#expiresOn', '2027-06-30');
  await smme.click('button:has-text("Upload")');
  await smme.locator('article', { hasText: 'Bank confirmation letter' }).waitFor();
  await shot(smme, '07-documents');
  const dl = await Promise.all([smme.waitForEvent('download'), smme.locator('a:has-text("Download")').first().click()]);
  if (!(await dl[0].suggestedFilename()).endsWith('.pdf')) throw new Error('download name');
  // link the registration document as evidence
  await smme.goto(`${smmeBase}/passport?section=company`);
  await smme.selectOption('#e-company\\.year_established', { label: 'Company registration documents' });
  await smme.click('button:has-text("Save section")');
  await expectText(smme, 'Documentary');
  step('document upload, download and evidence link');

  // ------------------------------------------------------------------ verification request and team
  await smme.goto(smmeBase);
  await smme.click('button:has-text("Ask EGA to verify us")');
  await expectText(smme, 'EGA is reviewing your organisation');
  await smme.goto(`${smmeBase}/team`);
  await smme.fill('#email', `colleague-${run}@smme.test`);
  await smme.click('button:has-text("Send invitation")');
  await expectText(smme, 'Invitation sent');
  const inviteText = await smme.locator('[role=status]').innerText();
  const inviteToken = inviteText.match(/token=([A-Za-z0-9_-]+)/)?.[1];
  if (!inviteToken) throw new Error('no development invitation link shown');
  await shot(smme, '08-team');
  step('verification request and team invitation');

  const colleague = await newPage();
  await signIn(colleague, { email: `colleague-${run}@smme.test`, name: 'Sipho Colleague', returnTo: `/invitations/accept?token=${inviteToken}` });
  await colleague.click('button:has-text("Accept invitation")');
  await colleague.waitForURL(new RegExp(`/app/w/${smmeId}`), { waitUntil: 'commit' });
  await colleague.goto(`${smmeBase}/sharing`);
  await expectText(colleague, 'Only owners can grant');
  step('colleague accepts invitation; members cannot manage sharing');

  // ------------------------------------------------------------------ EGA administrator
  const admin = await newPage();
  await signIn(admin, { email: 'admin@ega.test', name: 'First Administrator', otp: true, returnTo: `/invitations/accept?token=${adminToken}` });
  if (adminToken) {
    await admin.click('button:has-text("Accept invitation")');
    await admin.waitForURL(/\/app\/w\//, { waitUntil: 'commit' });
  }
  await admin.goto(`${WEB}/app`);
  await admin.waitForURL(/\/app\/w\//, { waitUntil: 'commit' });
  const egaBase = admin.url().replace(/\/app\/w\/([^/]+).*/, '/app/w/$1');
  await admin.goto(`${egaBase}/verification`);
  await expectText(admin, `Sample Steelworks ${run}`);
  await shot(admin, '09-ega-verification-queue');
  const smmeCase = admin.locator('article', { hasText: `Sample Steelworks ${run}` });
  await smmeCase.locator('input[value=verified]').check();
  await smmeCase.locator('button:has-text("Record decision")').click();
  // the browser blocks an empty reason; the API also rejects it (covered by API tests)
  if (await admin.locator('section', { hasText: 'Recent decisions' }).filter({ hasText: `Sample Steelworks ${run}` }).count()) throw new Error('decision recorded without a reason');
  await smmeCase.locator('textarea').fill('Registration certificate matches the company register.');
  await smmeCase.locator('button:has-text("Record decision")').click();
  await expectText(admin, '“Registration certificate matches the company register.”');
  step('EGA administrator joins, verifies with a required reason');

  await smme.goto(smmeBase);
  await expectText(smme, 'EGA has verified your organisation');
  step('SMME sees the verified status');

  // ------------------------------------------------------------------ corporate: MFA rule, verification
  const corp = await newPage();
  await signIn(corp, { email: `buyer-${run}@corp.test`, name: 'Naledi Buyer', register: true, returnTo: '/app/new-organisation' });
  await corp.check('input[value=corporate]');
  await corp.fill('#legalName', `Sample Mining Buyer ${run} Ltd`);
  await corp.selectOption('#regionCode', 'GP');
  await corp.selectOption('#industryCode', 'mining');
  await corp.click('button:has-text("Register organisation")');
  await expectText(corp, 'This workspace needs two-step verification');
  await shot(corp, '10-corporate-mfa-required');
  await corp.click('a:has-text("I have one: sign in again")');
  await corp.check('input[name=otp]');
  await corp.click('button[type=submit]');
  await expectText(corp, 'SMMEs sharing their Passport with you');
  const corpBase = corp.url().replace(/(\/app\/w\/[^/?]+).*/, '$1');
  const corpId = corpBase.split('/').pop();
  await corp.click('button:has-text("Ask EGA to verify us")');
  await expectText(corp, 'EGA is reviewing your organisation');
  await admin.goto(`${egaBase}/verification`);
  const corpCase = admin.locator('article', { hasText: `Sample Mining Buyer ${run}` });
  await corpCase.locator('input[value=verified]').check();
  await corpCase.locator('textarea').fill('Company registration confirmed with the registry.');
  await corpCase.locator('button:has-text("Record decision")').click();
  await expectText(admin, '“Company registration confirmed with the registry.”');
  step('corporate workspace requires MFA; EGA verifies the corporate');

  // ------------------------------------------------------------------ sharing and viewing
  await smme.goto(`${smmeBase}/sharing?q=${encodeURIComponent(`Mining Buyer ${run}`)}`);
  await smme.selectOption('#recipient', corpId);
  await smme.check('input[name=tiers][value=confidential]');
  await smme.fill('#purpose', 'Supplier registration');
  await smme.click('button:has-text("Grant access")');
  await expectText(smme, 'Access granted');
  step('SMME grants shared and confidential access to the corporate');

  await corp.goto(`${corpBase}/shared`);
  await corp.click(`a:has-text("Sample Steelworks ${run}")`);
  await expectText(corp, '12 Sample Street');
  await expectText(corp, 'R5m to R10m');
  await shot(corp, '11-corporate-views-shared-passport');
  const corpDl = await Promise.all([corp.waitForEvent('download'), corp.locator('a:has-text("Download")').first().click()]);
  await corpDl[0].path();
  step('corporate sees shared and confidential fields and downloads a document');

  await smme.goto(`${smmeBase}/sharing`);
  await expectText(smme, 'Viewed your Business Passport');
  await expectText(smme, 'Downloaded a document');
  await shot(smme, '12-sharing-and-access-log');
  await smme.locator('button:has-text("Withdraw")').first().click();
  await expectText(smme, 'No organisation has access beyond');
  await corp.goto(`${corpBase}/shared/${smmeId}`);
  await expectText(corp, 'Page not found');
  step('access log shows each view; withdrawal ends access immediately');

  // ------------------------------------------------------------------ opportunities and applications
  await corp.goto(`${corpBase}/opportunities/new`);
  await corp.fill('#title', `Supplier readiness programme ${run}`);
  await corp.fill('#summary', 'Twelve months of support to become ready to supply mining and industrial buyers.');
  await corp.fill('#description', 'An assessment, advisory support and introductions to procurement teams.');
  await corp.fill('#benefits', 'Advisory support on finance and quality\nIntroductions to buyers');
  const closes = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
  await corp.fill('#closesOn', closes);
  await corp.check('input[name=regionCodes][value=GP]');
  await corp.check('input[name=industryCodes][value=mfg]');
  await corp.fill('#minYearsTrading', '2');
  await corp.check('input[name=requiredDocuments][value=registration]');
  await corp.fill('#q0_label', 'What do you want to achieve in this programme?');
  await corp.fill('#places', '20');
  await corp.fill('#costToApplicant', 'Free');
  await corp.click('button:has-text("Save as draft")');
  await corp.waitForURL(/\/opportunities\/[0-9a-f-]{36}$/, { waitUntil: 'commit' });
  await corp.click('button:has-text("Publish")');
  await expectText(corp, 'Close applications now');
  const oppUrl = corp.url();
  const oppId = oppUrl.split('/').pop();
  step('verified corporate creates and publishes an opportunity');

  await visitor.goto(`${WEB}/opportunities`);
  await expectText(visitor, `Supplier readiness programme ${run}`);
  await shot(visitor, '19-public-opportunities');
  await visitor.goto(`${WEB}/opportunities/${oppId}`);
  await expectText(visitor, 'Register free to apply');
  await shot(visitor, '20-public-opportunity');
  step('public listing and detail page');

  await smme.goto(`${smmeBase}/opportunities?q=${encodeURIComponent(run)}`);
  await expectText(smme, 'Meets 3 of 3 criteria');
  await shot(smme, '21-smme-opportunities');
  await smme.click(`a:has-text("Supplier readiness programme ${run}")`);
  await smme.click('button:has-text("Apply with your Business Passport")');
  await smme.waitForURL(/\/applications\/[0-9a-f-]{36}$/, { waitUntil: 'commit' });
  await smme.getByLabel('What do you want to achieve in this programme?').fill('Win our first direct supply contract with a mining company.');
  await smme.click('button:has-text("Save draft")');
  await expectText(smme, 'Draft saved.');
  await smme.click('button:has-text("Submit application")');
  await expectText(smme, 'Tick the box to agree');
  await smme.check('input[name=consent]');
  await smme.click('button:has-text("Submit application")');
  await expectText(smme, 'Sharing active');
  await shot(smme, '22-smme-application-submitted');
  step('SMME applies with its Passport: draft, consent required, submitted');

  await corp.goto(`${corpBase}/notifications`);
  await expectText(corp, `New application: Sample Steelworks ${run}`);
  await shot(corp, '23-corporate-notifications');
  await corp.locator('li', { hasText: `New application: Sample Steelworks ${run}` }).locator('button:has-text("Open")').click();
  await corp.waitForURL(/\/applications\/[0-9a-f-]{36}$/, { waitUntil: 'commit' });
  await expectText(corp, 'Win our first direct supply contract');
  await corp.fill('#body', 'Thank you for applying. We will confirm the shortlist within two weeks.');
  await corp.click('button:has-text("Send")');
  await expectText(corp, 'We will confirm the shortlist');
  await corp.check('input[name=status][value=shortlisted]');
  await corp.click('button:has-text("Save and tell the applicant")');
  await expectText(corp, 'Saved. The applicant has been told.');
  await corp.check('input[name=status][value=successful]');
  await corp.fill('#reason', 'Welcome to the programme. Onboarding starts next month.');
  await corp.click('button:has-text("Save and tell the applicant")');
  await expectText(corp, '“Welcome to the programme. Onboarding starts next month.”');
  await shot(corp, '24-corporate-reviews-application');
  step('provider reviews, messages, shortlists and decides with a note');

  await smme.goto(`${smmeBase}/notifications`);
  await expectText(smme, 'Your application was successful');
  await smme.locator('li', { hasText: 'Your application was successful' }).first().locator('button:has-text("Open")').click();
  await expectText(smme, 'said: “Welcome to the programme');
  await expectText(smme, 'We will confirm the shortlist');
  await shot(smme, '25-smme-application-successful');
  step('SMME is notified and sees the outcome and messages');

  await admin.goto(egaBase);
  await expectText(admin, 'Emails waiting to send');
  await shot(admin, '26-ega-dashboard-email-outbox');
  step('EGA sees queued emails waiting for an email provider');

  // ------------------------------------------------------------------ switching workspaces
  await smme.goto(`${WEB}/app/new-organisation`);
  await smme.check('input[value=partner]');
  await smme.fill('#legalName', `Sample Advisory ${run} (Pty) Ltd`);
  await smme.selectOption('#regionCode', 'KZN');
  await smme.selectOption('#industryCode', 'prof');
  await smme.click('button:has-text("Register organisation")');
  await expectText(smme, 'two-step verification');
  await smme.goto(`${WEB}/app`);
  await expectText(smme, 'Choose a workspace');
  await shot(smme, '13-choose-workspace');
  await smme.goto(smmeBase);
  await smme.click('.switcher summary');
  await shot(smme, '14-workspace-switcher');
  step('workspace chooser and switcher with two workspaces');

  await smme.goto(`${smmeBase}/activity`);
  await shot(smme, '15-activity-log');
  await admin.goto(`${egaBase}/organisations`);
  await shot(admin, '16-ega-organisations');

  // ------------------------------------------------------------------ demo workspace and sign-out
  const demo = await newPage();
  await signIn(demo, { email: 'smme.owner@demo.ega.invalid' });
  await expectText(demo, 'Demonstration data');
  await shot(demo, '17-demo-workspace');
  await demo.click('button:has-text("Sign out")');
  await demo.waitForURL(`${WEB}/`, { waitUntil: 'commit' });
  await demo.goto(`${WEB}/app`);
  await demo.waitForURL(/\/realms\/ega\/protocol\/openid-connect\/auth/, { waitUntil: 'commit' });
  step('demo banner; sign-out ends the session');

  // ------------------------------------------------------------------ mobile
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: await smme.context().storageState() });
  const m = await mobile.newPage();
  await m.goto(`${smmeBase}/passport`);
  await shot(m, '18-mobile-passport');
  step('mobile layout');

  console.log('\nAll steps passed.');
} catch (err) {
  console.error('\n✘ FAILED:', err.message);
  if (last) {
    console.error('  at', last.url());
    await last.screenshot({ path: `${shots}/failure.png`, fullPage: true }).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  await browser.close();
}

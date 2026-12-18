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
  await colleague.waitForLoadState('networkidle');
  await colleague.click('button:has-text(\"Accept invitation\")');
  await colleague.waitForURL(new RegExp(`/app/w/${smmeId}`), { waitUntil: 'commit' });
  await colleague.goto(`${smmeBase}/sharing`);
  await expectText(colleague, 'Only owners can grant');
  step('colleague accepts invitation; members cannot manage sharing');

  // ------------------------------------------------------------------ EGA administrator
  const admin = await newPage();
  await signIn(admin, { email: 'admin@ega.test', name: 'First Administrator', otp: true, returnTo: `/invitations/accept?token=${adminToken}` });
  if (adminToken) {
    await admin.waitForLoadState('networkidle');
  await admin.click('button:has-text(\"Accept invitation\")');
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

  // ------------------------------------------------------------------ EDIF: framework, sign-off, assessments, plan, corrections
  // Test questions only, one per dimension. Real questions come from EGA's methodology team.
  await admin.goto(`${egaBase}/edif-framework`);
  await expectText(admin, 'EDIF framework editor');
  const dimLinks = await admin.locator('nav[aria-label="Dimensions"] a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  for (const [i, href] of dimLinks.entries()) {
    await admin.goto(`${WEB}${href}`);
    const add = admin.locator('form[aria-label="Add a question"]');
    if (!(await add.count())) break; // already added in an earlier run
    await add.locator('input[name=code]').fill(`T-${i + 1}`);
    await add.locator('input[name=question]').fill(`[Test question ${i + 1}] How well is this in place?`);
    for (const l of [1, 2, 3, 4, 5]) await add.locator(`input[name=option${l}]`).fill(['Not in place', 'Started informally', 'In place and used', 'Reviewed and improved', 'Best practice and measured'][l - 1]);
    await add.locator('button:has-text("Add question")').click();
    await expectText(admin, 'Question added.');
  }
  await shot(admin, '27-edif-framework-editor');
  if (await admin.locator('button:has-text("Submit for sign-off")').count()) {
    await admin.click('button:has-text("Submit for sign-off")');
    await expectText(admin, 'You submitted this version, so someone else must sign it off.');
  }
  step('EGA writes questions in the framework editor and submits version 1.0 for sign-off');

  await admin.goto(`${egaBase}/team`);
  await admin.fill('#email', `quality.lead-${run}@ega.test`);
  await admin.selectOption('#roleKey', 'ega.super_admin');
  await admin.click('button:has-text("Send invitation")');
  await expectText(admin, 'Invitation sent');
  const qlToken = (await admin.locator('[role=status]').innerText()).match(/token=([A-Za-z0-9_-]+)/)?.[1];
  const ql = await newPage();
  await signIn(ql, { email: `quality.lead-${run}@ega.test`, name: 'Quality Lead', otp: true, returnTo: `/invitations/accept?token=${qlToken}` });
  await ql.waitForLoadState('networkidle');
  await ql.click('button:has-text(\"Accept invitation\")');
  await ql.waitForURL(/\/app\/w\//, { waitUntil: 'commit' });
  await ql.goto(`${egaBase}/edif-framework`);
  if (await ql.locator('#pubnote').count()) {
    await ql.fill('#pubnote', 'Test sign-off for the walk-through.');
    await ql.click('button:has-text("Sign off and publish")');
    await expectText(ql, 'Signed off by Quality Lead');
  }
  step('a second EGA person signs off and publishes');

  await smme.goto(`${smmeBase}/assessment`);
  await smme.click('button:has-text("Start self-assessment")');
  await smme.waitForURL(/\/assessment\/[0-9a-f-]{36}/, { waitUntil: 'commit' });
  const selfUrl = smme.url().split('?')[0];
  const levels = [3, 2, 2, 3, 4, 3, 3, 2];
  const dimKeys = ['strategy', 'finance', 'market', 'operations', 'technology', 'people', 'governance', 'resilience'];
  for (const [i, lvl] of levels.entries()) {
    await smme.locator(`input[name^="level:"][value="${lvl}"]`).first().check();
    if (i < levels.length - 1) {
      await smme.click('button:has-text("Save and next dimension")');
      await smme.waitForURL(new RegExp(`dim=${dimKeys[i + 1]}`), { waitUntil: 'commit' });
      await smme.locator('form p.eyebrow').first().waitFor();
    } else { await smme.click('button:has-text("Save answers")'); await expectText(smme, 'Saved 1 answer'); }
  }
  await shot(smme, '28-smme-assessment-question');
  await smme.click('button:has-text("See my results")');
  await expectText(smme, 'Your maturity profile');
  await expectText(smme, '2.75');
  await shot(smme, '29-smme-assessment-results');
  await smme.click('button:has-text("Create my development plan")');
  await smme.waitForURL(/\/plan\/[0-9a-f-]{36}/, { waitUntil: 'commit' });
  await expectText(smme, 'Financial Management scored 2.00 (Developing)');
  await smme.locator('summary:has-text("Review and confirm")').first().click();
  await smme.locator('form[aria-label^="Update"]').first().locator('input[name=responsible]').fill('Owner, with an advisor');
  await smme.locator('form[aria-label^="Update"]').first().locator('button:has-text("Save")').click();
  await expectText(smme, 'Saved.');
  await shot(smme, '30-smme-development-plan');
  step('SMME self-assesses (2.75, as in the methodology example) and gets a development plan');

  await smme.goto(`${smmeBase}/assessment`);
  await smme.locator('form', { hasText: 'Request independent assessment' }).locator('input[name=consent]').check();
  await smme.click('button:has-text("Request independent assessment")');
  await expectText(smme, 'EGA will assign an assessor');
  await admin.goto(`${egaBase}/assessments`);
  await admin.locator('form[aria-label^="Assign Sample Steelworks"]').locator('button:has-text("Assign")').click();
  await admin.locator('section[aria-labelledby=mine] a', { hasText: `Sample Steelworks ${run}` }).first().waitFor();
  await admin.locator('section[aria-labelledby=mine] a', { hasText: `Sample Steelworks ${run}` }).first().click();
  await admin.waitForURL(/\/assessments\/[0-9a-f-]{36}/, { waitUntil: 'commit' });
  for (let i = 0; i < 8; i++) {
    await admin.locator('input[name^="level:"][value="3"]').first().check();
    await admin.locator('select[name^="quality:"]').first().selectOption('independently_verified');
    if (i < 7) {
      await admin.click('button:has-text("Save and next dimension")');
      await admin.waitForURL(new RegExp(`dim=${dimKeys[i + 1]}`), { waitUntil: 'commit' });
      await admin.locator('form p.eyebrow').first().waitFor();
    }
    else { await admin.click('button:has-text("Save answers")'); await expectText(admin, 'Saved 1 answer'); }
  }
  await admin.locator('table input[name^="adj:"]').nth(1).fill('2.5');
  await admin.locator('table input[name^="why:"]').nth(1).fill('Management accounts exist but are three months behind.');
  await shot(admin, '31-assessor-workspace');
  await admin.click('button:has-text("Complete and tell the business")');
  await expectText(admin, 'Overall 2.94 / 5');
  step('EGA assigns itself, assesses from evidence and adjusts one score with a reason');

  await smme.goto(`${smmeBase}/assessment`);
  await smme.locator('a', { hasText: 'independent' }).first().click();
  await expectText(smme, 'adjusted from 3.00');
  await smme.selectOption('#dimensionId', { label: 'Financial Management' });
  await smme.fill('#message', 'Our management accounts are up to date; the March accounts are in our Passport.');
  await smme.click('button:has-text("Ask for a correction")');
  await expectText(smme, 'Waiting for the assessor');
  await admin.reload();
  await admin.locator('input[name=outcome][value=corrected]').check();
  await admin.locator('input[name=newScore]').fill('3');
  await admin.locator('textarea[name=response]').fill('Checked the March accounts; they are current.');
  await admin.click('button:has-text("Send answer")');
  await expectText(admin, 'Overall 3.00 / 5');
  await smme.reload();
  await expectText(smme, '2.50 → 3.00');
  await shot(smme, '32-smme-independent-results-corrected');
  step('SMME asks for a correction; the assessor corrects it and the change is recorded');

  // ------------------------------------------------------------------ programmes and impact
  await corp.goto(`${corpBase}/programmes/new`);
  await corp.fill('#pf-title', `Supplier development programme ${run}`);
  await corp.fill('#pf-obj', 'Help manufacturers become ready to supply mining and industrial buyers.');
  await corp.selectOption('#pf-opp', { label: `Supplier readiness programme ${run}` });
  await corp.fill('#pf-start', '2027-01-15');
  await corp.fill('#pf-end', '2027-12-15');
  await corp.fill('#pf-places', '20');
  await corp.check('input[name=interventionKeys][value=supplier_readiness]');
  await corp.check('input[name=interventionKeys][value=mentorship]');
  await shot(corp, '33-programme-builder');
  await corp.click('button:has-text("Save and start the programme")');
  await corp.waitForURL(/\/programmes\/[0-9a-f-]{36}$/, { waitUntil: 'commit' });
  const progBase = corp.url();
  await expectText(corp, 'Running');
  await corp.goto(`${progBase}?tab=participants`);
  await corp.locator('li', { hasText: `Sample Steelworks ${run}` }).locator('button:has-text("Enrol")').click();
  // the enrolled business leaves the "Ready to enrol" list and appears in the participants table
  await corp.locator('table a', { hasText: `Sample Steelworks ${run}` }).waitFor();
  await corp.goto(`${progBase}?tab=milestones`);
  await corp.fill('#nm-title', 'Registered on the buyer supplier portal');
  await corp.fill('#nm-due', '2027-04-30');
  await corp.click('button:has-text("Add milestone")');
  await expectText(corp, 'Milestone added.');
  await corp.goto(`${progBase}?tab=participants`);
  await shot(corp, '34-programme-participants');
  step('corporate builds a programme on its opportunity, starts it and enrols the successful applicant');

  await smme.goto(`${smmeBase}/programmes`);
  await smme.click(`a:has-text("Supplier development programme ${run}")`);
  await smme.click('a:has-text("Your progress and reporting")');
  await smme.waitForURL(/\/participants\/[0-9a-f-]{36}$/, { waitUntil: 'commit' });
  const participantPath = new URL(smme.url()).pathname.split('/participants/')[1];
  await smme.selectOption('#ri-k', 'revenue');
  await smme.selectOption('#ri-p', 'baseline');
  await smme.fill('#ri-v', '4 200 000');
  await smme.click('button:has-text("Save figure")');
  await expectText(smme, 'Figure saved.');
  await shot(smme, '35-smme-programme-reporting');
  step('the business sees the programme and reports its baseline');

  await corp.goto(`${progBase}/participants/${participantPath}`);
  await corp.selectOption('#dl-k', 'mentorship');
  await corp.fill('#dl-h', '2');
  await corp.fill('#dl-x', 'Mentoring on pricing and tender documents.');
  await corp.click('button:has-text("Record support")');
  await expectText(corp, 'Support recorded.');
  await corp.locator('form[aria-label="Progress on Registered on the buyer supplier portal"] select[name=status]').selectOption('done');
  await corp.locator('form[aria-label="Progress on Registered on the buyer supplier portal"] button:has-text("Save")').click();
  await expectText(corp, 'Achieved');
  await shot(corp, '36-programme-participant-record');
  await corp.goto(`${progBase}/impact`);
  await expectText(corp, 'No comparison yet');
  step('owner records support and milestone progress; the impact report waits for a second period');

  const demoCorp = await newPage();
  await signIn(demoCorp, { email: 'corporate.manager@demo.ega.invalid', otp: true });
  await demoCorp.goto(`${WEB}/app`);
  await demoCorp.locator('a', { hasText: 'Sample Industrial Group' }).first().click().catch(() => {});
  await demoCorp.waitForURL(/\/app\/w\/[0-9a-f-]{36}/, { waitUntil: 'commit' });
  const demoCorpBase = demoCorp.url().match(/.*\/app\/w\/[0-9a-f-]{36}/)[0];
  await demoCorp.goto(`${demoCorpBase}/programmes`);
  await demoCorp.click('a:has-text("Sample Supplier Development Programme (demonstration)")');
  await demoCorp.click('a:has-text("Impact report")');
  await expectText(demoCorp, 'Outputs: what the programme delivered');
  await expectText(demoCorp, '(+20.7%)');
  await expectText(demoCorp, 'demonstration businesses');
  await shot(demoCorp, '37-impact-report');
  const csv = await Promise.all([demoCorp.waitForEvent('download'), demoCorp.click('a:has-text("Excel (CSV)")')]);
  if (!(await csv[0].suggestedFilename()).endsWith('.csv')) throw new Error('impact export is not a CSV');
  await demoCorp.selectOption('#ir-ev', 'documented');
  await demoCorp.click('button:has-text("Update report")');
  await expectText(demoCorp, 'with documentary evidence');
  step('impact report on the demonstration programme: outputs, outcomes with evidence, results, CSV export, evidence filter');

  await admin.goto(`${egaBase}/programmes`);
  await admin.click('a:has-text("Sample Supplier Development Programme (demonstration)")');
  await admin.waitForURL(/\/programmes\/[0-9a-f-]{36}$/, { waitUntil: 'commit' });
  await admin.goto(`${admin.url()}?tab=reviews`);
  await admin.click('button:has-text("Start or continue a review")');
  await admin.waitForURL(/\/reviews\/[0-9a-f-]{36}$/, { waitUntil: 'commit' });
  const forms = admin.locator('form[aria-label^="Score "]');
  const n = await forms.count();
  for (let i = 0; i < n; i++) {
    const f = forms.nth(i);
    await f.locator('select[name=score]').selectOption(i === 8 ? '2' : '4');
    await f.locator('textarea[name=design]').fill('Sample review note.');
    await f.locator('button:has-text("Save")').click();
    await admin.locator('article').nth(i).locator('.badge-green').waitFor();
  }
  await admin.fill('#rv-s', 'Sample finding: clear objectives and regular support; outcomes are almost all self-reported.');
  await admin.fill('#rv-l', 'Demonstration data only; no documents were checked.');
  await shot(admin, '38-ega-programme-review');
  await admin.click('button:has-text("Complete and share with the programme owner")');
  await expectText(admin, 'Overall 3.80 of 5');
  await demoCorp.goto(`${demoCorpBase}/notifications`);
  await expectText(demoCorp, 'EGA completed a review');
  step('EGA reviews programme effectiveness on the ten section 8 dimensions; the owner is told');

  // ------------------------------------------------------------------ supplier search
  await smme.goto(`${smmeBase}/sharing`);
  await smme.click('button:has-text("List my business")');
  await expectText(smme, 'Your business is now listed in supplier search.');
  await smme.click('button:has-text("Show it")');
  await expectText(smme, 'Your EDIF maturity band now shows in supplier search.');
  await corp.goto(`${corpBase}/suppliers`);
  await expectText(corp, 'Sample Packaging');
  await expectText(corp, `Sample Steelworks ${run}`);
  await expectText(corp, 'EDIF: Established (independent)');
  await shot(corp, '39-supplier-search');
  await corp.fill('#sq', 'packaging');
  await corp.click('form[aria-label=Filters] button:has-text("Search")');
  await corp.waitForURL(/q=packaging/, { waitUntil: 'commit' });
  await corp.locator('article', { hasText: 'Sample Packaging' }).locator('button:has-text("Add to shortlist")').click();
  await expectText(corp, 'Saved to your shortlist.');
  await corp.goto(`${corpBase}/suppliers?q=steelworks`);
  const card = corp.locator('article', { hasText: `Sample Steelworks ${run}` });
  await card.locator('summary:has-text("Ask to see more")').click();
  await card.locator('input[name=tiers][value=confidential]').check();
  await card.locator('textarea[name=purpose]').fill('Supplier onboarding for conveyor guards on our Rustenburg site.');
  await shot(corp, '40-supplier-request');
  await card.locator('button:has-text("Send request")').click();
  await expectText(corp, 'Request sent');
  await corp.goto(`${corpBase}/suppliers?view=shortlist`);
  await corp.locator('form[aria-label="Note on Sample Packaging"] input[name=note]').fill('Quote for printed sleeves');
  await corp.locator('form[aria-label="Note on Sample Packaging"] button:has-text("Save")').click();
  await expectText(corp, 'Saved to your shortlist.');
  step('corporate searches listed businesses, filters, shortlists with a note and asks one to share more');

  await smme.goto(`${smmeBase}/sharing`);
  await expectText(smme, 'Requests to see more (1 waiting)');
  await expectText(smme, 'Supplier onboarding for conveyor guards');
  await shot(smme, '41-smme-access-request');
  await smme.click('button:has-text("Approve")');
  // the answered request moves to "Earlier requests" and the access appears under "Who can see more"
  await expectText(smme, 'Earlier requests');
  await smme.locator('td', { hasText: `Sample Mining Buyer ${run}` }).first().waitFor();
  await corp.goto(`${corpBase}/suppliers?view=requests`);
  await expectText(corp, 'Approved');
  await expectText(corp, 'unless the business withdraws it');
  step('the business approves only the shared part, for 30 days; the corporate sees the answer');

  // ------------------------------------------------------------------ research and media
  await admin.goto(egaBase);
  await admin.click('nav a:has-text("Research and media")');
  await admin.click('a:has-text("New media item")');
  await admin.waitForURL(/\/content\/new\?area=media/, { waitUntil: 'commit' });
  await admin.selectOption('#cf-kind', 'interview');
  await admin.selectOption('#cf-series', 'smme_stories');
  await admin.fill('#cf-title', `Sample interview ${run}: from one welding machine to a supply contract`);
  await admin.fill('#cf-summary', 'Sample content for testing: a fictional founder on the documents and partners behind her first corporate contract.');
  await admin.fill('#cf-body', '## How it started\n\nThis is **sample text** for testing the publishing workflow.\n\n- Registration documents\n- A quality certificate\n- A mentor\n\nRead more about [EGA Connect](https://example.org).');
  await admin.check('input[name=topics][value=market_access]');
  await admin.fill('#cf-tags', 'procurement, supplier readiness');
  await admin.fill('#cf-seo', 'A sample interview used to test EGA Media publishing.');
  await admin.click('button:has-text("Save draft")');
  await admin.waitForURL(/\/content\/[0-9a-f-]{36}$/, { waitUntil: 'commit' });
  const mediaItem = admin.url();
  await admin.click('button:has-text("Send for review")');
  await expectText(admin, 'Waiting for another editor');
  await admin.goto(`${egaBase}/content`);
  await shot(admin, '42-content-studio');
  await ql.goto(mediaItem);
  await expectText(ql, 'Your review');
  await ql.click('button:has-text("Publish now")');
  await expectText(ql, 'View on the website');
  step('an EGA editor writes an interview; a second editor reviews and publishes it');

  await visitor.goto(`${WEB}/media`);
  await expectText(visitor, 'The SMME Stories');
  await visitor.click(`a:has-text("Sample interview ${run}")`);
  await expectText(visitor, 'Not sponsored.');
  await expectText(visitor, 'Registration documents');
  await shot(visitor, '43-media-article');

  await admin.goto(`${egaBase}/content/new?area=research`);
  await admin.selectOption('#cf-kind', 'report');
  await admin.fill('#cf-title', `Sample report ${run}: access to finance for small manufacturers`);
  await admin.fill('#cf-summary', 'Sample report for testing the research library. Not an EGA finding.');
  await admin.check('input[name=topics][value=access_to_finance]');
  await admin.fill('#cf-sectors', 'Manufacturing');
  await admin.click('button:has-text("Save draft")');
  await admin.waitForURL(/\/content\/[0-9a-f-]{36}$/, { waitUntil: 'commit' });
  const reportItem = admin.url();
  await admin.setInputFiles('#cf-file', pdf);
  await admin.click('form[aria-label="Publication file"] button:has-text("Upload")');
  await expectText(admin, 'virus-scanned');
  await admin.click('button:has-text("Send for review")');
  await expectText(admin, 'Waiting for another editor');
  await ql.goto(reportItem);
  await ql.click('button:has-text("Publish now")');
  await expectText(ql, 'View on the website');
  await visitor.goto(`${WEB}/research?topic=access_to_finance`);
  await expectText(visitor, `Sample report ${run}`);
  await shot(visitor, '44-research-library');
  const pdfDl = await Promise.all([visitor.waitForEvent('download'), visitor.locator('a:has-text("Download PDF")').first().click()]);
  if (!(await pdfDl[0].suggestedFilename()).endsWith('.pdf')) throw new Error('research download is not a PDF');
  step('a research report with a scanned PDF is reviewed, published and downloaded from the library');

  await smme.goto(`${smmeBase}/sharing`);
  await smme.click('button:has-text("I agree")');
  await expectText(smme, 'anonymised and combined with others');
  await admin.goto(`${egaBase}/research`);
  await expectText(admin, 'Agreed to research use');
  await shot(admin, '45-research-analytics');
  step('a business agrees to research use; research analytics show only combined data');

  // ------------------------------------------------------------------ development partners and funders
  async function registerVerified(email, name, type, legalName, region, industry) {
    const page = await newPage();
    await signIn(page, { email, name, otp: true, register: true, returnTo: '/app/new-organisation' });
    await page.check(`input[value=${type}]`);
    await page.fill('#legalName', legalName);
    await page.selectOption('#regionCode', region);
    await page.selectOption('#industryCode', industry);
    await page.click('button:has-text("Register organisation")');
    await page.waitForURL(/\/app\/w\/[0-9a-f-]{36}/, { waitUntil: 'commit' });
    const base = page.url().replace(/(\/app\/w\/[^/?]+).*/, '$1');
    await page.goto(base);
    await page.click('button:has-text("Ask EGA to verify us")');
    await expectText(page, 'EGA is reviewing your organisation');
    await admin.goto(`${egaBase}/verification`);
    const c = admin.locator('article', { hasText: legalName });
    await c.locator('input[value=verified]').check();
    await c.locator('textarea').fill('Registration confirmed for the walk-through.');
    await c.locator('button:has-text("Record decision")').click();
    await expectText(admin, '“Registration confirmed for the walk-through.”');
    return { page, base };
  }
  const { page: adv, base: advBase } = await registerVerified(`adviser-${run}@partner.test`, 'Thandi Adviser', 'partner', `Sample Growth Advisers ${run} (Pty) Ltd`, 'GP', 'prof');
  await adv.goto(`${advBase}/service-profile`);
  await adv.check('input[name=kinds][value=business_adviser]');
  await adv.check('input[name=kinds][value=mentor]');
  await adv.check('input[name=services][value=financial_management]');
  await adv.check('input[name=services][value=mentorship]');
  await adv.check('input[name=regions][value=GP]');
  await adv.fill('#sp-desc', 'Sample profile: advisers for small manufacturers.');
  await adv.fill('#sp-spec', 'Costing, pricing and monthly management accounts');
  await adv.click('button:has-text("Save profile")');
  await expectText(adv, 'Saved. Businesses see this');
  await shot(adv, '46-partner-service-profile');
  step('a verified development partner publishes its service profile');

  await smme.goto(`${smmeBase}/support?kind=partner`);
  const advCard = smme.locator('article', { hasText: `Sample Growth Advisers ${run}` });
  await advCard.locator('summary:has-text("Ask for support")').click();
  await advCard.locator('input[name=services][value=financial_management]').check();
  await advCard.locator('textarea[name=message]').fill('We need help with costing and monthly management accounts.');
  await advCard.locator('input[name=consent]').check();
  await shot(smme, '47-smme-find-support');
  await advCard.locator('button:has-text("Send request")').click();
  await smme.waitForURL(/\/engagements\/[0-9a-f-]{36}$/, { waitUntil: 'commit' });
  const engPath = new URL(smme.url()).pathname.split('/engagements/')[1];
  await expectText(smme, 'Waiting for the partner');
  await adv.goto(`${advBase}/engagements/${engPath}`);
  await adv.fill('#eg-resp', 'Happy to help. First session next week.');
  await adv.click('button:has-text("Accept engagement")');
  await expectText(adv, 'Record a session');
  await adv.selectOption('#s-type', 'advisory');
  await adv.selectOption('#s-iv', 'financial_management');
  await adv.fill('#s-hours', '2');
  await adv.fill('#s-desc', 'Set up a chart of accounts and a monthly close checklist.');
  await adv.click('button:has-text("Save session")');
  await expectText(adv, 'Saved. The business can see it.');
  await adv.fill('#r-p', 'December 2026');
  await adv.fill('#r-g', 'Chart of accounts in place; first monthly close done.');
  await adv.click('button:has-text("Share with the business")');
  await expectText(adv, 'Report shared with the business.');
  await shot(adv, '48-partner-engagement');
  await adv.click('a:has-text("Business Passport")');
  await expectText(adv, '12 Sample Street');
  step('a business asks the partner for support; the partner accepts, records a session and a report, and can see the shared Passport');

  await smme.goto(`${smmeBase}/engagements/${engPath}`);
  await expectText(smme, 'Chart of accounts in place');
  await smme.locator('summary:has-text("End this engagement")').click();
  await smme.fill('#cl-r', 'Accounts are running well now.');
  await smme.click('form[aria-label="End the engagement"] button:has-text("Save")');
  await expectText(smme, 'How was');
  await smme.check('input[name=rating][value="5"]');
  await smme.fill('#rv-c', 'Practical and patient.');
  await smme.click('button:has-text("Submit review")');
  await expectText(smme, 'Practical and patient.');
  // The business is listed in supplier search, so the partner still sees its public profile, but no longer the shared part.
  await adv.goto(`${advBase}/shared/${smmeId}`);
  await expectText(adv, 'You can see: Public, Platform members.');
  if (await adv.getByText('12 Sample Street').count()) throw new Error('shared information still visible after the engagement ended');
  step('the business completes and reviews the engagement; the partner\'s access ends at once');

  const { page: fin, base: finBase } = await registerVerified(`funder-${run}@funder.test`, 'Kabelo Funder', 'funder', `Sample Growth Finance ${run} (Pty) Ltd`, 'WC', 'finance');
  await fin.goto(`${finBase}/service-profile`);
  await fin.check('input[name=fundingTypes][value=working_capital]');
  await fin.fill('#fp-min', '100000');
  await fin.fill('#fp-max', '2000000');
  await fin.fill('#fp-ready', 'Have six months of bank statements and a signed contract ready.');
  await fin.click('button:has-text("Save profile")');
  await expectText(fin, 'Saved. Businesses see this');
  await fin.goto(`${finBase}/opportunities/new`);
  await fin.selectOption('#kind', 'funding');
  await fin.fill('#title', `Sample working capital ${run}`);
  await fin.fill('#summary', 'Sample funding opportunity for businesses with signed contracts.');
  await fin.fill('#closesOn', closes);
  await fin.click('button:has-text("Save as draft")');
  await fin.waitForURL(/\/opportunities\/[0-9a-f-]{36}$/, { waitUntil: 'commit' });
  const fOpp = fin.url();
  const fOppId = fOpp.split('/').pop();
  await fin.click('button:has-text("Publish")');
  await expectText(fin, 'Close applications now');
  await smme.goto(`${smmeBase}/opportunities/${fOppId}`);
  await smme.click('button:has-text("Apply with your Business Passport")');
  await smme.waitForURL(/\/applications\/[0-9a-f-]{36}$/, { waitUntil: 'commit' });
  const fAppId = smme.url().split('/').pop();
  await smme.fill('#a-amount', '450000');
  await smme.check('input[name=consent]');
  await smme.click('button:has-text("Submit application")');
  await expectText(smme, 'Submitted.');
  await fin.goto(`${finBase}/opportunities/${fOppId}/applications/${fAppId}`);
  await fin.check('input[name=status][value=successful]');
  await fin.click('button:has-text("Save and tell the applicant")');
  await expectText(fin, 'Record the approved amount');
  await fin.click('a:has-text("Record the approved amount")');
  await fin.waitForURL(/\/funding\/[0-9a-f-]{36}$/, { waitUntil: 'commit' });
  const row = fin.locator('tr', { hasText: `Sample Steelworks ${run}` });
  await row.locator('input[name=approvedAmount]').fill('400000');
  await row.locator('button:has-text("Record approval")').click();
  await expectText(fin, 'Approved, not yet paid');
  await fin.locator('tr', { hasText: `Sample Steelworks ${run}` }).locator('summary:has-text("Record payment")').click();
  await fin.locator('tr', { hasText: `Sample Steelworks ${run}` }).locator('input[name=amount]').fill('250000');
  await fin.locator('tr', { hasText: `Sample Steelworks ${run}` }).locator('button:has-text("Save payment")').click();
  await fin.locator('tr', { hasText: `Sample Steelworks ${run}` }).locator('.badge', { hasText: 'Partly paid out' }).waitFor();
  await shot(fin, '49-funding-pipeline');
  const fcsv = await Promise.all([fin.waitForEvent('download'), fin.click('a:has-text("Export outcomes")')]);
  if (!(await fcsv[0].suggestedFilename()).endsWith('.csv')) throw new Error('funding export is not a CSV');
  await smme.goto(`${smmeBase}/applications/${fAppId}`);
  await expectText(smme, 'Paid out so far');
  await shot(smme, '50-smme-funding-status');
  step('a funder publishes funding; the business applies for R450 000; the funder records R400 000 approved and R250 000 paid, kept apart');

  // ------------------------------------------------------------------ privacy and data
  const csp = (await smme.goto(`${smmeBase}/privacy`)).headers()['content-security-policy'] ?? '';
  if (!csp.includes("frame-ancestors 'none'") || !csp.includes('form-action')) throw new Error('signed-in pages lack the content security policy');
  const exp = await Promise.all([smme.waitForEvent('download'), smme.click(`a:has-text("Everything about Sample Steelworks")`)]);
  if (!(await exp[0].suggestedFilename()).endsWith('.json')) throw new Error('organisation export is not JSON');
  await smme.selectOption('#pv-kind', 'correction');
  await smme.fill('#pv-det', 'Our trading address changed in November; please correct the verification record.');
  await smme.click('button:has-text("Send to EGA")');
  await expectText(smme, 'Sent to EGA');
  await admin.goto(egaBase);
  await admin.click('nav a:has-text("Privacy requests")');
  const pr = admin.locator('article', { hasText: 'Our trading address changed' });
  await pr.locator('textarea[name=response]').fill('We updated the verification record with your new address.');
  await shot(admin, '51-privacy-requests');
  await pr.locator('button:has-text("Completed")').click();
  await expectText(admin, 'No open requests');
  await smme.reload();
  await expectText(smme, 'We updated the verification record with your new address.');
  await shot(smme, '52-privacy-and-data');
  step('a business downloads its data and asks for a correction; the Information Officer answers within the platform');

  await colleague.goto(`${smmeBase}/privacy`);
  await colleague.selectOption('#pv-kind', 'deletion');
  await colleague.fill('#pv-det', 'I have left the business. Please delete my account.');
  await colleague.click('button:has-text("Send to EGA")');
  await expectText(colleague, 'Sent to EGA');
  await admin.goto(`${egaBase}/privacy-requests`);
  const del = admin.locator('article', { hasText: 'I have left the business' });
  await del.locator('summary:has-text("Erase")').click();
  await del.locator('input[name=confirm]').check();
  await del.locator('button:has-text("Erase now")').click();
  await del.waitFor({ state: 'detached', timeout: 15000 });
  await admin.goto(`${egaBase}/privacy-requests?status=all`);
  await admin.locator('article', { hasText: 'I have left the business' }).getByText('Completed').first().waitFor();
  await colleague.goto(smmeBase);
  await expectText(colleague, 'not a member');
  step('a person\'s account is erased on request; they lose access at once');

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

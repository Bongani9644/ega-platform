// Records a guided tour of the working platform, one video per role, for showing to people before a
// test server exists. Uses the demonstration data left by walkthrough.mjs.
//   node e2e/tour.mjs <out dir> <json config>
import { chromium } from 'playwright';
import fs from 'node:fs';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const [outDir, configPath] = process.argv.slice(2);
const roles = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const size = { width: 1280, height: 800 };
const browser = await chromium.launch({ channel: 'chrome' });

async function caption(page, title, text) {
  await page.evaluate(([t, x]) => {
    document.getElementById('__tour')?.remove();
    const d = document.createElement('div');
    d.id = '__tour';
    d.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:99999;max-width:900px;background:rgba(20,43,69,.94);color:#fff;font:15px/1.45 Inter,system-ui,sans-serif;padding:12px 20px;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.25);text-align:center';
    d.innerHTML = `<strong style="color:#8FD17E">${t}</strong>${x ? ` &nbsp;·&nbsp; ${x}` : ''}`;
    document.body.appendChild(d);
  }, [title, text]);
}
async function card(page, kicker, title, lines) {
  await page.setContent(`<html><body style="margin:0;height:100vh;display:flex;flex-direction:column;justify-content:center;padding:0 110px;background:#142B45;color:#fff;font-family:Inter,system-ui,sans-serif">
    <div style="color:#8FD17E;font-weight:700;letter-spacing:.08em;text-transform:uppercase;font-size:15px">${kicker}</div>
    <div style="font-size:44px;font-weight:800;margin:14px 0 22px">${title}</div>
    ${lines.map((l) => `<div style="font-size:19px;color:#C9D4E0;margin:6px 0">${l}</div>`).join('')}
  </body></html>`);
  await page.waitForTimeout(4200);
}
async function browse(page, ms = 5200) {
  const h = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  await page.waitForTimeout(1400);
  if (h > 40) {
    const steps = 30, down = Math.min(h, 1400);
    for (let i = 1; i <= steps; i++) { await page.evaluate((y) => scrollTo(0, y), Math.round((down * i) / steps)); await page.waitForTimeout(60); }
    await page.waitForTimeout(900);
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'smooth' }));
    await page.waitForTimeout(900);
  } else await page.waitForTimeout(ms - 1400);
}

let n = 0;
for (const role of roles) {
  n += 1;
  let storageState;
  if (role.email) {
    const pre = await browser.newContext({ viewport: size });
    const p = await pre.newPage();
    await p.goto(`${WEB}/auth/login?returnTo=${encodeURIComponent('/app')}`);
    await p.fill('#email', role.email);
    if (await p.locator('input[name=otp]').count()) await p.check('input[name=otp]');
    await p.click('button[type=submit]');
    await p.waitForURL((u) => u.origin === WEB && !u.pathname.startsWith('/auth'), { waitUntil: 'commit' });
    storageState = await pre.storageState();
    await pre.close();
  }
  const ctx = await browser.newContext({ viewport: size, storageState, recordVideo: { dir: `${outDir}/raw-${n}`, size } });
  const page = await ctx.newPage();
  await card(page, `Part ${n} of ${roles.length}`, role.title, role.intro);
  if (role.pages) {
    for (const pg of role.pages) {
      await page.goto(`${WEB}${pg.path}`);
      await caption(page, pg.title, pg.text);
      await browse(page);
    }
  } else {
    await page.goto(`${WEB}/app/w/${role.orgId}`);
    await page.waitForLoadState('networkidle');
    const links = await page.locator('nav[aria-label$="workspace"] a').evaluateAll((as) => as.map((a) => ({ href: a.getAttribute('href'), label: a.textContent.trim() })));
    for (const l of links) {
      if (role.skip?.some((s) => l.label.startsWith(s))) continue;
      await page.locator(`nav[aria-label$="workspace"] a[href="${l.href}"]`).click();
      await page.waitForURL((u) => u.pathname === l.href, { waitUntil: 'load' });
      await page.waitForLoadState('networkidle');
      const label = l.label.replace(/ \(\d+ new\)$/, '');
      await caption(page, `${role.who}: ${label}`, role.notes?.[label] ?? '');
      await browse(page);
    }
  }
  await page.waitForTimeout(600);
  await ctx.close();
  console.log('recorded', role.title);
}
await browser.close();

// Phone screenshots of the member portal, for the mobile review. Builds the
// same throwaway sample site the guides use (nothing touches real data), signs
// in as a plain member and as an admin, and saves a picture of each page at
// three phone widths to tools/guides/output/phone-shots/.
//
//   node tools/guides/phone-shots/run.js
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { chromium } = require('playwright');
const { start: startServers, portalEnv } = require('../lib/servers');

const HERE = path.resolve(__dirname, '..');
const work = path.join(HERE, 'work', 'phone-shots');
const out = path.join(HERE, 'output', 'phone-shots');
const PYTHON = process.env.PYTHON || 'python3';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const PHONES = [
  { name: '375', width: 375, height: 667 },   // iPhone SE
  { name: '390', width: 390, height: 844 },   // iPhone 13–15
  { name: '412', width: 412, height: 915 },   // Pixel 7
];

function run(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { cwd: HERE, stdio: 'inherit', ...options });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed`);
}

const log = [];
async function shot(page, file, { full = false } = {}) {
  await sleep(700);
  await page.screenshot({ path: path.join(out, file), fullPage: full });
  log.push(`ok   ${file}`);
}

async function signIn(browser, base, login) {
  const ctx = await browser.newContext({ baseURL: base, extraHTTPHeaders: { Origin: base } });
  const page = await ctx.newPage();
  await page.goto('/');
  await page.fill('input[type=email]', login.email);
  await page.fill('input[type=password]', login.password);
  await page.click('button[type=submit]');
  await page.locator('input[type=password]').waitFor({ state: 'detached', timeout: 15000 });
  // Keep the welcome tour out of the pictures.
  await ctx.request.post('/api/tour/decline').catch(() => {});
  const state = await ctx.storageState();
  await ctx.close();
  return state;
}

async function phoneContext(browser, base, phone, storageState) {
  return browser.newContext({
    baseURL: base, storageState, viewport: { width: phone.width, height: phone.height },
    deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  });
}

// Each picture is tried on its own, so one page that fails does not lose the rest.
async function attempt(name, fn) {
  try { await fn(); } catch (e) { log.push(`FAIL ${name}: ${e.message.split('\n')[0]}`); }
}

async function page(ctx, url, ready) {
  const p = await ctx.newPage();
  await p.goto(url);
  if (ready) await ready(p).waitFor({ timeout: 20000 });
  await p.waitForLoadState('networkidle').catch(() => {});
  return p;
}

(async () => {
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(work, 'assets'), { recursive: true });
  fs.mkdirSync(out, { recursive: true });
  run(process.execPath, [path.join(HERE, 'setup/index.js'), work], { env: portalEnv(work) });
  run(process.execPath, [path.join(__dirname, 'member.js'), work], { env: portalEnv(work) });
  run(PYTHON, [path.join(HERE, 'setup/portraits.py'), work]);
  const facts = JSON.parse(fs.readFileSync(path.join(work, 'facts.json'), 'utf8'));

  const portal = await startServers(work);
  const browser = await chromium.launch();
  try {
    const member = await signIn(browser, portal.base, facts.member);
    const admin = await signIn(browser, portal.base, facts.login);

    for (const phone of PHONES) {
      const w = phone.name;

      // Signed out
      const anon = await phoneContext(browser, portal.base, phone);
      await attempt(`${w} sign-in`, async () => {
        const p = await page(anon, '/', p => p.locator('input[type=email]'));
        await shot(p, `${w}-01-sign-in.png`);
        await p.locator('input[type=email]').tap();
        await shot(p, `${w}-01b-sign-in-typing.png`);
      });
      await anon.close();

      // A plain member
      const m = await phoneContext(browser, portal.base, phone, member);
      await attempt(`${w} my-week`, async () => {
        const p = await page(m, '/', p => p.locator('#root header, header').first());
        await shot(p, `${w}-02-my-week.png`);
        await shot(p, `${w}-02-my-week-full.png`, { full: true });
        await p.locator('button[aria-controls="mobile-nav-panel"]').tap();
        await shot(p, `${w}-03-menu-open.png`);
      });
      await attempt(`${w} calendar`, async () => {
        const p = await page(m, '/calendar');
        await sleep(1500);
        await shot(p, `${w}-04-calendar.png`);
        await shot(p, `${w}-04-calendar-full.png`, { full: true });
      });
      await attempt(`${w} directory`, async () => {
        const p = await page(m, '/directory', p => p.getByText(/\d+ families/));
        await shot(p, `${w}-05-directory.png`);
        await p.mouse.wheel(0, 700);
        await shot(p, `${w}-05b-directory-cards.png`);
      });
      await attempt(`${w} my-household`, async () => {
        const p = await page(m, '/profile');
        await sleep(1500);
        await shot(p, `${w}-06-my-household.png`);
        await shot(p, `${w}-06-my-household-full.png`, { full: true });
      });
      await m.close();

      // An admin
      const a = await phoneContext(browser, portal.base, phone, admin);
      await attempt(`${w} admin directory`, async () => {
        const p = await page(a, '/directory', p => p.getByText(/\d+ families/));
        await p.mouse.wheel(0, 700);
        await shot(p, `${w}-07-directory-admin-cards.png`);
        await p.getByRole('button', { name: /Add Member/ }).first().tap();
        await shot(p, `${w}-08-add-member-popup.png`);
      });
      await attempt(`${w} attendance`, async () => {
        const p = await page(a, '/attendance');
        await sleep(1500);
        await shot(p, `${w}-09-attendance.png`);
      });
      await attempt(`${w} contributions`, async () => {
        const p = await page(a, '/contributions');
        await sleep(1500);
        await shot(p, `${w}-10-contributions.png`);
      });
      await a.close();
    }
  } finally {
    await browser.close().catch(() => {});
    portal.stop();
    fs.writeFileSync(path.join(out, 'log.txt'), log.join('\n') + '\n');
    console.log(log.join('\n'));
  }
})().catch(e => { console.error(e); process.exit(1); });

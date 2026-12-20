// Before-and-after screenshots of the Settings page and the Edit Member box,
// for a pull request. Builds the same throwaway sample site the guides use
// (nothing touches real data), signs in as a plain member and as an admin, and
// saves pictures at a phone width and a desktop width to
// tools/guides/output/form-shots/.
//
//   node tools/guides/form-shots/run.js
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { chromium } = require('playwright');
const { start: startServers, portalEnv } = require('../lib/servers');

const HERE = path.resolve(__dirname, '..');
const work = path.join(HERE, 'work', 'form-shots');
const out = path.join(HERE, 'output', 'form-shots');
const PYTHON = process.env.PYTHON || 'python3';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const SIZES = [
  { name: 'phone', width: 390, height: 844, mobile: true },
  { name: 'desktop', width: 1280, height: 900, mobile: false },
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

function context(browser, base, size, storageState) {
  return browser.newContext(size.mobile ? {
    baseURL: base, storageState, viewport: { width: size.width, height: size.height },
    deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  } : {
    baseURL: base, storageState, viewport: { width: size.width, height: size.height }, deviceScaleFactor: 1,
  });
}

async function attempt(name, fn) {
  try { await fn(); } catch (e) { log.push(`FAIL ${name}: ${e.message.split('\n')[0]}`); }
}

async function open(ctx, url, ready) {
  const p = await ctx.newPage();
  await p.goto(url);
  if (ready) await ready(p).waitFor({ timeout: 20000 });
  await p.waitForLoadState('networkidle').catch(() => {});
  return p;
}

// The new layout has parts to open; the old one has none, and this is skipped.
async function openPart(page, scope, title) {
  const button = scope.getByRole('button', { name: new RegExp(`^${title}`) }).first();
  if (await button.count()) { await button.click(); return true; }
  return false;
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

    for (const size of SIZES) {
      const w = size.name;
      const m = await context(browser, portal.base, size, member);
      await attempt(`${w} settings`, async () => {
        const p = await open(m, '/profile', p => p.getByRole('heading', { level: 2, name: 'Settings' }));
        await sleep(1500);
        await shot(p, `${w}-1-settings.png`);
        await shot(p, `${w}-1-settings-full.png`, { full: true });
        const self = p.locator('[data-tour="profile-self"]');
        if (await openPart(p, self, 'Contact details')) {
          await shot(p, `${w}-2-contact-open-full.png`, { full: true });
          await openPart(p, self, 'Contact details');
          await openPart(p, self, 'Worship role preferences');
          await shot(p, `${w}-3-worship-open-full.png`, { full: true });
        }
      });
      await m.close();

      const a = await context(browser, portal.base, size, admin);
      await attempt(`${w} edit member`, async () => {
        const p = await open(a, '/directory', p => p.getByText(/\d+ families/));
        await p.getByTitle('Edit').first().click();
        await p.getByText('Edit Member', { exact: true }).waitFor({ timeout: 10000 });
        await sleep(1500);
        await shot(p, `${w}-4-edit-member.png`);
        const box = p.locator('.popup-fit').first();
        await box.locator('.overflow-y-auto').first().evaluate(el => el.scrollTo(0, el.scrollHeight)).catch(() => {});
        await shot(p, `${w}-4b-edit-member-scrolled.png`);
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

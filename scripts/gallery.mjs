// Capture DoraHacks gallery shots (each under 2 MB) and the square logo.
// Run: node scripts/gallery.mjs
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const webDir = join(root, 'web');
const shots = join(webDir, 'shots');
mkdirSync(shots, { recursive: true });
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png' };
const server = createServer((req, res) => {
  const path = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  try {
    const body = readFileSync(join(webDir, path));
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = 'http://127.0.0.1:' + server.address().port + '/';

const browser = await chromium.launch({
  executablePath: process.env.HOME +
    '/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
  args: ['--no-sandbox'],
});
const errors = [];
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e)));
await page.goto(url, { waitUntil: 'load' });
await page.waitForTimeout(1200);

const shot = async (selector, name) => {
  const el = page.locator(selector).first();
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const path = join(shots, name);
  await el.screenshot({ path, type: 'jpeg', quality: 86 });
  const kb = Math.round(statSync(path).size / 1024);
  console.log(name, kb + 'KB');
  if (statSync(path).size >= 2 * 1024 * 1024) { console.error('OVER 2MB', name); process.exitCode = 1; }
};

// 1 solvency: fresh strip plus hero, first paint numbers already final
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(400);
await page.screenshot({ path: join(shots, 'gallery-1-solvency.jpg'), type: 'jpeg', quality: 86,
  clip: { x: 248, y: 0, width: 1192, height: 1000 } });
console.log('gallery-1-solvency.jpg', Math.round(statSync(join(shots, 'gallery-1-solvency.jpg')).size / 1024) + 'KB');

// 2 till PAID (simulated exact button visible in frame, labelled as such)
await page.click('#btnExact');
await page.waitForTimeout(700);
if ((await page.textContent('#screenState')) !== 'PAID') { console.error('till not PAID'); process.exitCode = 1; }
await shot('#till', 'gallery-2-till-paid.jpg');

// 3 inclusion proof for customer 42
await page.click('#ledgerBody tr[data-id="42"]');
await page.waitForFunction(
  () => document.getElementById('proofVerdict').textContent.includes('Proof verified'),
  null, { timeout: 8000 });
await page.waitForTimeout(900);
await shot('#ledger', 'gallery-3-proof.jpg');

// 4 inspector: real output of npm run inspect -- --demo, rendered legibly
const demo = execSync('node scripts/inspect-payment.mjs --demo', { cwd: root, encoding: 'utf8' });
const verdict = JSON.parse(demo.slice(demo.indexOf('{')));
const checks = Object.entries(verdict.checks)
  .map(([k, v]) => '<li><span>' + (k === 'duplicate' ? 'not duplicate' : k) + '</span><b>' + ((k === 'duplicate' ? !v : v) ? 'pass' : 'fail') + '</b></li>').join('');
const insp = await browser.newPage({ viewport: { width: 1200, height: 840 } });
await insp.setContent(`<!doctype html><style>
  body{margin:0;font-family:system-ui,sans-serif;background:#08170f;color:#eef8f1;padding:56px}
  .eyebrow{color:#3ddc97;letter-spacing:.16em;text-transform:uppercase;font-size:14px;font-weight:800}
  h1{font-size:52px;margin:10px 0 6px} .sub{color:#b9d8c4;font-size:20px;line-height:1.5;max-width:900px}
  .card{background:#0e2a1a;border:1px solid rgba(61,220,151,.35);border-radius:22px;padding:34px;margin-top:34px}
  .verdict{font-size:64px;font-weight:900;color:#3ddc97} code{color:#d9f6e8;word-break:break-all;font-size:17px}
  ul{list-style:none;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:14px 44px;margin:28px 0 0}
  li{display:flex;justify-content:space-between;border-bottom:1px solid rgba(255,255,255,.14);padding-bottom:10px;font-size:21px;text-transform:capitalize}
  li b{color:#3ddc97} .foot{color:#9fc4ad;font-size:17px;margin-top:30px;line-height:1.55}
  </style>
  <p class="eyebrow">OneTill · Payment proof inspector</p>
  <h1>Every refusal names the exact failure</h1>
  <p class="sub">Pool, asset, amount, customer muxed id, memo, expiry and duplication checked.
  Refunds recognised, exact by default, hash chained receipt log, 15 of 15 cheats refused.</p>
  <div class="card"><div class="verdict">${verdict.verdict}</div>
  <code>tx ${verdict.txHash}</code><ul>${checks}</ul></div>
  <p class="foot">Real output of npm run inspect -- --demo on the kill test transaction.
  Live exact payment customer 7, 0.2500000 XLM: 8a18b934…c7d1 on Stellar testnet.</p>`);
await insp.screenshot({ path: join(shots, 'gallery-4-inspector.jpg'), type: 'jpeg', quality: 88 });
console.log('gallery-4-inspector.jpg', Math.round(statSync(join(shots, 'gallery-4-inspector.jpg')).size / 1024) + 'KB');

// Logo: square, legible at thumbnail size
const logo = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
await logo.setContent(`<!doctype html><style>
  body{margin:0;width:1024px;height:1024px;font-family:system-ui,sans-serif;color:#eef8f1;
  background:radial-gradient(700px 500px at 85% 0%,rgba(61,220,151,.45),transparent 60%),
  linear-gradient(140deg,#08170f,#0e3d25);display:flex;flex-direction:column;
  align-items:center;justify-content:center;text-align:center}
  .mark{width:250px;height:250px;border-radius:64px;background:#3ddc97;color:#08170f;
  display:grid;place-items:center;font-size:150px;font-weight:900;margin-bottom:54px}
  h1{font-size:168px;margin:0;letter-spacing:-.03em}
  p{font-size:47px;color:#b9d8c4;margin:26px 70px 0;line-height:1.35}
  .w{color:#3ddc97;font-weight:800}</style>
  <div class="mark">W</div><h1>OneTill</h1>
  <p>One muxed pool.<br>A <span class="w">W address</span> per customer.</p>`);
await logo.screenshot({ path: join(webDir, 'logo.png'), type: 'png' });
console.log('web/logo.png', Math.round(statSync(join(webDir, 'logo.png')).size / 1024) + 'KB');

await browser.close();
server.close();
console.log('console errors:', errors.length);
for (const e of errors) console.error('CONSOLE ERROR:', e);
if (errors.length) process.exit(1);
console.log('gallery complete');

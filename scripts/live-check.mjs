// Live till verification, added 25 December 2026. Serves web/ locally,
// drives headless Chromium, and proves the judge path end to end:
// the QR encodes the exact SEP-7 URI, a fake screenshot stays NOT
// PAID, a real one stroop short testnet payment stays NOT PAID, and a
// real exact testnet payment read back from the public RPC flips the
// till to PAID. Desktop and mobile viewports, zero console errors.
// Needs network access to Friendbot and the Soroban testnet RPC.
// Run: node scripts/live-check.mjs
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const webDir = join(root, 'web');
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
console.log('serving', url);

const browserEnv = { ...process.env };
for (const k of Object.keys(browserEnv)) {
  if (/proxy/i.test(k)) delete browserEnv[k];
}
const browser = await chromium.launch({
  executablePath: process.env.HOME +
    '/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
  env: browserEnv,
  args: ['--no-sandbox'],
});
const errors = [];
// Sandbox note: headless Chromium here cannot tunnel the egress proxy
// (ERR_TUNNEL_CONNECTION_FAILED), while Node reaches the same public
// endpoints fine. The harness forwards only Friendbot and the public
// Soroban RPC through Node fetch. Transactions, events and verdicts
// are real testnet; only the transport hop differs from a judge
// browser on open internet.
async function forwardPublicEndpoints(page) {
  await page.route(/friendbot\.stellar\.org|soroban-testnet\.stellar\.org/, async route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET,POST,OPTIONS',
          'access-control-allow-headers': '*',
        },
      });
      return;
    }
    try {
      const res = await fetch(req.url(), {
        method: req.method(),
        headers: { 'content-type': req.headers()['content-type'] || 'application/json' },
        body: req.method() === 'POST' ? req.postData() : undefined,
      });
      const body = Buffer.from(await res.arrayBuffer());
      await route.fulfill({
        status: res.status,
        headers: {
          'content-type': res.headers.get('content-type') || 'application/json',
          'access-control-allow-origin': '*',
        },
        body,
      });
    } catch (e) {
      await route.fulfill({ status: 502, body: String(e) });
    }
  });
}
const watch = page => {
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
};
const assert = (cond, label) => {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + label);
  if (!cond) process.exitCode = 1;
};

async function exercise(page, label) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  // Small invoice so the live payments are tiny testnet amounts.
  await page.fill('#tillAmount', '0.2500000');
  await page.dispatchEvent('#tillAmount', 'change');
  await page.waitForTimeout(400);

  const qr = await page.evaluate(() => ({
    uri: window.__onetillQrUri,
    modules: window.__onetillQrModules,
    w: document.getElementById('tillWAddress').textContent,
    linkText: document.getElementById('sep7Uri').textContent,
  }));
  assert(qr.uri && qr.uri.startsWith('web+stellar:pay?'), label + ' QR encodes a SEP-7 pay URI');
  const parsed = new URL(qr.uri);
  assert(parsed.searchParams.get('destination') === qr.w, label + ' QR destination is the W address');
  assert(parsed.searchParams.get('amount') === '0.2500000', label + ' QR amount is exact');
  assert(parsed.searchParams.get('asset_code') === 'XLM', label + ' QR asset is XLM');
  assert(qr.modules >= 41, label + ' QR module count ' + qr.modules + ' is a real code, not a pattern');
  assert(qr.linkText === qr.uri, label + ' visible URI matches the QR payload');
  const darkPixels = await page.evaluate(() => {
    const c = document.getElementById('payQr');
    const ctx = c.getContext('2d');
    const img = ctx.getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    for (let i = 0; i < img.length; i += 4) if (img[i] < 60) dark++;
    return dark;
  });
  assert(darkPixels > 1000, label + ' QR canvas is drawn, ' + darkPixels + ' dark pixels');

  await page.selectOption('#tillAsset', 'USDC');
  await page.waitForTimeout(400);
  const usdcQr = new URL(await page.evaluate(() => window.__onetillQrUri));
  assert(usdcQr.searchParams.get('asset_code') === 'USDC', label + ' QR switches to USDC');
  assert(usdcQr.searchParams.get('asset_issuer') ===
    'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
    label + ' QR USDC issuer is Circle testnet');
  assert(usdcQr.searchParams.get('amount') === '0.2500000', label + ' QR USDC amount exact');
  assert((await page.textContent('#screenAmount')).includes('USDC'),
    label + ' till screen switches to USDC');
  assert(usdcQr.searchParams.get('destination') ===
    'WA5PAGIFV7XLPZ3SSH2566LFDO6G5SPIYTY6YEZ37UQKGXPW4POOUAAAAAAAAAAAA4ERG',
    label + ' USDC W address derives from Circle pool CA5P, not campaign pool');
  assert((await page.textContent('#tillWAddress')).trim() ===
    usdcQr.searchParams.get('destination'), label + ' till shows Circle pool W address');
  // Live exact USDC payment through the switched till, verified PAID.
  await page.click('#btnLiveExact');
  await page.waitForFunction(
    () => window.__onetillLivePaidTx || document.getElementById('screenReason').textContent.includes('failed'),
    null, { timeout: 180000 });
  const usdcPaidTx = await page.evaluate(() => window.__onetillLivePaidTx || null);
  assert(!!usdcPaidTx, label + ' live exact USDC payment landed, tx ' + usdcPaidTx);
  assert((await page.textContent('#screenState')) === 'PAID',
    label + ' live exact USDC payment flips to PAID');
  const usdcStatus = await page.textContent('#liveStatus');
  assert(usdcStatus.includes('CA5PAGIFV7XLPZ3SSH2566LFDO6G5SPIYTY6YEZ37UQKGXPW4POOUEFB'),
    label + ' USDC event read back to Circle pool');
  assert(usdcStatus.includes('muxed customer 7'), label + ' USDC muxed customer read from event');
  await page.selectOption('#tillAsset', 'XLM');
  await page.waitForTimeout(400);
  assert(new URL(await page.evaluate(() => window.__onetillQrUri)).searchParams.get('asset_code') === 'XLM',
    label + ' QR switches back to XLM for live payments');

  await page.click('#btnFake');
  await page.waitForTimeout(500);
  assert((await page.textContent('#screenState')) === 'NOT PAID', label + ' fake screenshot stays NOT PAID');

  await page.click('#btnLiveShort');
  await page.waitForFunction(
    () => window.__onetillLiveShortTx || document.getElementById('screenReason').textContent.includes('failed'),
    null, { timeout: 120000 });
  const shortTx = await page.evaluate(() => window.__onetillLiveShortTx || null);
  assert(!!shortTx, label + ' live one stroop short payment landed, tx ' + shortTx);
  assert((await page.textContent('#screenState')) === 'NOT PAID',
    label + ' live short payment stays NOT PAID');
  assert((await page.textContent('#screenReason')).includes('one stroop short'),
    label + ' short reason named on screen');

  await page.click('#btnLiveExact');
  await page.waitForFunction(
    () => window.__onetillLivePaidTx || document.getElementById('screenReason').textContent.includes('failed'),
    null, { timeout: 120000 });
  const paidTx = await page.evaluate(() => window.__onetillLivePaidTx || null);
  assert(!!paidTx, label + ' live exact payment landed, tx ' + paidTx);
  assert((await page.textContent('#screenState')) === 'PAID', label + ' live exact payment flips to PAID');
  const status = await page.textContent('#liveStatus');
  assert(status.includes('Read back from public RPC'), label + ' event read back from public RPC');
  assert(status.includes('muxed customer 7'), label + ' muxed customer read from event');
  return { shortTx, paidTx, usdcPaidTx, uri: qr.uri };
}

const desktop = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
watch(desktop);
await forwardPublicEndpoints(desktop);
const d = await exercise(desktop, 'desktop');
await desktop.evaluate(() => document.getElementById('till').scrollIntoView());
await desktop.waitForTimeout(600);
await desktop.screenshot({ path: join(webDir, 'shots/live-desktop.png') });
console.log('wrote web/shots/live-desktop.png');

const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
watch(mobile);
await forwardPublicEndpoints(mobile);
await mobile.goto(url, { waitUntil: 'load' });
await mobile.waitForTimeout(1500);
const mQr = await mobile.evaluate(() => window.__onetillQrUri);
assert(!!mQr && mQr.includes('amount=0.2500000'), 'mobile QR encodes default invoice');
await mobile.click('#btnJudgeRun');
await mobile.waitForTimeout(1800);
assert((await mobile.textContent('#screenState')) === 'NOT PAID', 'mobile judge step 1 fake stays NOT PAID');
await mobile.waitForFunction(
  () => window.__onetillLivePaidTx || document.getElementById('screenReason').textContent.includes('failed'),
  null, { timeout: 180000 });
const mobilePaidTx = await mobile.evaluate(() => window.__onetillLivePaidTx || null);
assert(!!mobilePaidTx, 'mobile judge live exact payment landed, tx ' + mobilePaidTx);
assert((await mobile.textContent('#screenState')) === 'PAID', 'mobile judge live exact flips to PAID');
const mobileStatus = await mobile.textContent('#liveStatus');
assert(mobileStatus.includes('muxed customer 7'), 'mobile muxed customer read from event');
await mobile.evaluate(() => document.getElementById('till').scrollIntoView());
await mobile.waitForTimeout(600);
await mobile.screenshot({ path: join(webDir, 'shots/live-mobile.png') });
console.log('wrote web/shots/live-mobile.png');

await browser.close();
server.close();
console.log('console errors:', errors.length);
for (const e of errors) console.error('CONSOLE ERROR:', e);
console.log(JSON.stringify({ desktop: d, mobilePaidTx }, null, 2));
if (errors.length) process.exit(1);
if (process.exitCode) process.exit(process.exitCode);
console.log('live check complete');

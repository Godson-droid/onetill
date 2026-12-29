// Serve web/ locally, drive it with headless Chromium, verify the till
// flip, an attack rejection and an in browser proof, capture desktop and
// mobile full page screenshots, and fail on any console error.
// Run: node scripts/screenshot.mjs
import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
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

const browser = await chromium.launch({
  executablePath: process.env.HOME +
    '/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
  args: ['--no-sandbox'],
});
const errors = [];
const watch = page => {
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
};
const assert = (cond, label) => {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + label);
  if (!cond) process.exitCode = 1;
};
mkdirSync(join(webDir, 'shots'), { recursive: true });

// Desktop: attack first, then exact flip, then proof, then capture.
const desktop = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
watch(desktop);
await desktop.goto(url, { waitUntil: 'load' });
await desktop.waitForTimeout(2900); // count up and chart settle

assert(await desktop.textContent('#liabXlm') === '20.13928', 'liabilities correct on first paint, 20.13928 XLM');
assert((await desktop.textContent('.freshStrip')).includes('Final judge 14/14'), 'fresh proof strip above campaign hero');
assert((await desktop.textContent('h1')).includes('hundred customer addresses'), 'hero says customer addresses');
assert((await desktop.textContent('.heroNote')).includes('simulated campaign'), 'simulated testnet line beside first count');
assert((await desktop.textContent('#solvency')).includes('100 self created customer addresses'), 'solvency card says customer addresses');
assert((await desktop.textContent('.freshStrip')).includes('Guardian multisig 2 of 3'), 'fresh card multisig');
assert((await desktop.textContent('.freshStrip')).includes('Quarantine + refund'), 'fresh card quarantine refund');
assert((await desktop.textContent('.freshStrip')).includes('External customer run'), 'fresh card external run');
assert((await desktop.textContent('.freshStrip')).includes('51 tests and verifier 63 of 63 at run time'), 'external run dated counts on demo');
assert((await desktop.textContent('.freshStrip')).includes('MCP transcript'), 'fresh card MCP transcript');
assert((await desktop.textContent('.freshStrip')).includes('x402 style 402 receipt'), 'fresh card x402 style receipt');
assert((await desktop.textContent('.freshStrip')).includes('Hosted verifier'), 'fresh card hosted verifier');
assert((await desktop.textContent('.sidePool')).includes('Fresh pools'), 'sidebar pool header fresh first');
assert((await desktop.textContent('#evidenceLinks')).includes('Hosted verifier snapshot'), 'evidence links hosted verifier');
const verifyPage = await desktop.evaluate(async () => { const r = await fetch('verify.html'); return { status: r.status, text: await r.text() }; });
assert(verifyPage.status === 200 && verifyPage.text.includes('108 of 108') && (verifyPage.text.match(/<li>/g) || []).length >= 99, 'hosted verifier page lists 108 checks');
assert((await desktop.textContent('#ledgerCount')).includes('100 self created customer addresses'), 'ledger heading says customer addresses');
assert((await desktop.inputValue('#tillAmount')) === '0.2500000', 'default invoice matches live proof 0.25 XLM');
assert((await desktop.textContent('#liabStroops')) === '201,392,800', 'static liability stroops in HTML');
assert((await desktop.textContent('#poolStroops')) === '201,393,355', 'static pooled stroops in HTML');
assert(await desktop.textContent('#poolXlm') === '20.1393355', 'pooled correct on first paint, 20.1393355 XLM');
assert((await desktop.textContent('#screenState')) === 'NOT PAID', 'till starts NOT PAID');

const qrUri = await desktop.evaluate(() => window.__onetillQrUri);
const qrParsed = new URL(qrUri);
assert(qrUri.startsWith('web+stellar:pay?'), 'QR encodes a SEP-7 pay URI');
assert(qrParsed.searchParams.get('destination') ===
  (await desktop.textContent('#tillWAddress')).trim(), 'QR destination is the customer W address');
assert(qrParsed.searchParams.get('amount') === '0.2500000', 'QR amount matches the invoice exactly');

await desktop.selectOption('#tillAsset', 'USDC');
await desktop.waitForTimeout(400);
const usdcUri = new URL(await desktop.evaluate(() => window.__onetillQrUri));
assert(usdcUri.searchParams.get('asset_code') === 'USDC', 'QR switches to USDC');
assert(usdcUri.searchParams.get('asset_issuer') ===
  'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5', 'QR USDC issuer is Circle testnet');
assert(usdcUri.searchParams.get('amount') === '0.2500000', 'QR USDC amount stays exact 0.25');
assert((await desktop.textContent('#screenAmount')).includes('USDC'), 'till screen amount switches to USDC');
assert((await desktop.textContent('#checkAsset')).includes('Circle testnet USDC'), 'asset check names Circle USDC');
assert(usdcUri.searchParams.get('destination') ===
  'WA5PAGIFV7XLPZ3SSH2566LFDO6G5SPIYTY6YEZ37UQKGXPW4POOUAAAAAAAAAAAA4ERG',
  'USDC W address derives from Circle pool CA5P, not campaign pool');
assert((await desktop.textContent('#tillWAddress')).trim() ===
  usdcUri.searchParams.get('destination'), 'till shows Circle pool W address in USDC mode');
assert((await desktop.textContent('#tillPoolNote')).includes('CA5PAGIFV7XLPZ3SSH2566LFDO6G5SPIYTY6YEZ37UQKGXPW4POOUEFB'),
  'pool note names Circle pool in USDC mode');
assert((await desktop.textContent('#solvency')).includes('self created customer addresses'),
  'liabilities label says self created customer addresses');
await desktop.click('#btnExact');
await desktop.waitForTimeout(500);
assert((await desktop.textContent('#screenState')) === 'PAID', 'USDC exact simulated flips PAID');
await desktop.selectOption('#tillAsset', 'XLM');
await desktop.waitForTimeout(400);
assert(new URL(await desktop.evaluate(() => window.__onetillQrUri)).searchParams.get('asset_code') === 'XLM',
  'QR switches back to XLM');
assert((await desktop.textContent('#screenState')) === 'NOT PAID', 'asset switch resets till NOT PAID');

await desktop.click('#btnPartial');
await desktop.waitForTimeout(600);
assert((await desktop.textContent('#screenState')) === 'NOT PAID', 'partial payment stays NOT PAID');
assert((await desktop.textContent('#screenReason')).includes('one stroop short'),
  'partial reason names the missing stroop');

await desktop.click('#btnFake');
await desktop.waitForTimeout(600);
assert((await desktop.textContent('#screenState')) === 'NOT PAID', 'fake screenshot stays NOT PAID');

await desktop.click('#btnExact');
await desktop.waitForTimeout(700);
assert((await desktop.textContent('#screenState')) === 'PAID', 'exact deposit flips screen to PAID');

await desktop.click('#ledgerBody tr[data-id="42"]');
await desktop.waitForFunction(
  () => document.getElementById('proofVerdict').textContent.includes('Proof verified'),
  null, { timeout: 8000 });
assert(true, 'customer 42 inclusion proof verified in browser');
const stepCount = await desktop.locator('#proofSteps li').count();
assert(stepCount >= 7, 'proof shows ' + stepCount + ' hashing steps');

// Fallback SHA 256 must match the known vector for "abc".
const fallbackHex = await desktop.evaluate(() => {
  const out = window.__onetillSha256Fallback(new TextEncoder().encode('abc'));
  return Array.from(out).map(x => x.toString(16).padStart(2, '0')).join('');
});
assert(fallbackHex === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  'pure JS SHA 256 fallback matches the abc test vector');

await desktop.waitForTimeout(900);
await desktop.screenshot({ path: join(webDir, 'shots/desktop.png'), fullPage: true });
console.log('wrote web/shots/desktop.png');

// Mobile: fresh page, full page capture, till still functional.
const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
watch(mobile);
await mobile.goto(url, { waitUntil: 'load' });
await mobile.waitForTimeout(2900);
await mobile.selectOption('#tillAsset', 'USDC');
await mobile.waitForTimeout(400);
assert((await mobile.evaluate(() => window.__onetillQrUri)).includes('asset_code=USDC'),
  'mobile QR switches to Circle USDC');
await mobile.selectOption('#tillAsset', 'XLM');
await mobile.waitForTimeout(300);
await mobile.click('#btnReplay');
await mobile.waitForTimeout(600);
assert((await mobile.textContent('#screenState')) === 'NOT PAID', 'mobile replay stays NOT PAID');
await mobile.click('#btnExact');
await mobile.waitForTimeout(700);
assert((await mobile.textContent('#screenState')) === 'PAID', 'mobile exact deposit flips to PAID');
await mobile.click('#ledgerBody tr[data-id="7"]');
await mobile.waitForFunction(
  () => document.getElementById('proofVerdict').textContent.includes('Proof verified'),
  null, { timeout: 8000 });
assert(true, 'mobile customer 7 proof verified in browser');
await mobile.evaluate(() => window.scrollTo(0, 0));
await mobile.waitForTimeout(500);
await mobile.screenshot({ path: join(webDir, 'shots/mobile.png'), fullPage: true });
console.log('wrote web/shots/mobile.png');

await browser.close();
server.close();
console.log('console errors:', errors.length);
for (const e of errors) console.error('CONSOLE ERROR:', e);
if (errors.length) process.exit(1);
if (process.exitCode) process.exit(process.exitCode);
console.log('screenshot check complete');

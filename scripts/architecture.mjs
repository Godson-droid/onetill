// Regenerate web/shots/architecture.jpg with padded, wrapped boxes so
// no text touches or clips the right edge. Run: node scripts/architecture.mjs
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { statSync } from 'node:fs';
import { chromium } from 'playwright-core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'web/shots/architecture.jpg');
const box = (title, lines) =>
  `<div class="box"><h3>${title}</h3><p>${lines.join('<br>')}</p></div>`;
const html = `<!doctype html><style>
*{box-sizing:border-box} body{margin:0;width:1600px;height:1000px;padding:56px 64px;
font-family:system-ui,sans-serif;background:#07231a;color:#eef8f1}
h1{font-size:54px;margin:0 0 8px} .sub{font-size:25px;color:#b9d8c4;margin:0 0 40px}
.row{display:grid;grid-template-columns:1fr 34px 1fr 34px 1fr 34px 1fr;align-items:stretch}
.row2{display:grid;grid-template-columns:1fr 1fr 1fr;gap:34px;margin:34px 0 0 180px}
.box{background:#0d3524;border:2px solid rgba(190,240,210,.55);border-radius:22px;
padding:26px 28px;min-height:215px;overflow-wrap:break-word}
.box h3{font-size:31px;margin:0 0 14px} .box p{font-size:23px;line-height:1.45;color:#d7ecdd;margin:0}
.arrow{align-self:center;text-align:center;font-size:30px;color:#9fd8b4}
.down{height:34px;margin-left:180px;display:grid;grid-template-columns:1fr 1fr 1fr;gap:34px}
.down span{text-align:center;color:#9fd8b4;font-size:26px}
.foot{font-size:23px;color:#b9d8c4;margin-top:44px}
</style>
<h1>OneTill architecture</h1>
<p class="sub">One pool. A W address per customer. Books anyone can recompute.</p>
<div class="row">
${box('Customers', ['Pay their own', 'W address', 'SEP 7 QR or wallet'])}<div class="arrow">→</div>
${box('Soroban pool', ['One contract', 'XLM or Circle USDC', 'Event carries the', 'customer number'])}<div class="arrow">→</div>
${box('Subledger', ['Anyone recomputes', 'credits from public', 'events. Replays and', 'wrong asset refused'])}<div class="arrow">→</div>
${box('Merkle root', ['Liabilities anchored', 'Watcher delay', 'Guardian can veto', 'Withdrawals capped'])}
</div>
<div class="down"><span>↓</span><span>↓</span><span>↓</span></div>
<div class="row2">
${box('Staff till', ['PAID only on exact pool,', 'asset, amount, customer', 'and unseen transaction.', 'Fake screenshot stays', 'NOT PAID'])}
${box('Operator', ['Three SDK calls', 'Signed webhook on credit', 'Inspector and hash', 'chained receipts'])}
${box('Judge', ['npm run judge', 'Fresh pool, 14 checks', 'Verifier 100 of 100', '147 inclusion proofs'])}
</div>
<p class="foot">Accountability, not trustlessness. Operator custody stays visible against recomputed credits.</p>`;

const browser = await chromium.launch({
  executablePath: process.env.HOME +
    '/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.setContent(html);
await page.waitForTimeout(400);
// Fail if any box text overflows its box.
const overflow = await page.evaluate(() =>
  [...document.querySelectorAll('.box')].filter(b =>
    b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1).length);
if (overflow) { console.error('FAIL architecture text overflow in', overflow, 'boxes'); process.exit(1); }
await page.screenshot({ path: out, type: 'jpeg', quality: 88 });
await browser.close();
console.log('wrote web/shots/architecture.jpg', Math.round(statSync(out).size / 1024) + 'KB, no overflow');

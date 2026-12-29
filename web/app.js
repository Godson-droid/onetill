'use strict';
const D = window.ONETILL;
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = id => document.getElementById(id);
const EXPLORER = 'https://stellar.expert/explorer/testnet';
const fmtInt = n => Number(n).toLocaleString('en-US');
const stroopsToXlm = s => {
  const v = BigInt(s); const whole = v / 10000000n; const frac = (v % 10000000n).toString().padStart(7, '0');
  return whole.toString() + '.' + frac;
};
const shortHash = h => h.slice(0, 10) + '…' + h.slice(-6);
const shortAddr = a => a.slice(0, 8) + '…' + a.slice(-6);

/* ---------- header, sidebar, hero numbers ---------- */
const C = D.campaign;
$('sidePoolId').textContent = D.poolContract;
$('sidePoolLink').href = EXPLORER + '/contract/' + D.poolContract;
$('topSurplus').textContent = 'surplus ' + fmtInt(C.surplusStroops) + ' stroops';
$('liabStroops').textContent = fmtInt(C.totalLiabilitiesStroops);
$('poolStroops').textContent = fmtInt(C.pooledBalanceStroops);
$('reconLiabVal').textContent = fmtInt(C.totalLiabilitiesStroops);
$('reconPoolVal').textContent = fmtInt(C.pooledBalanceStroops);
$('proofRootHash').textContent = C.rootHash;
$('proofAnchorLink').href = EXPLORER + '/tx/' + C.anchorTx;

// First paint must already be correct: set final values, no count up
// through wrong liabilities. Motion lives in the ticker and pulse.
$('liabXlm').textContent = Number(stroopsToXlm(C.totalLiabilitiesStroops)).toFixed(5);
$('poolXlm').textContent = stroopsToXlm(C.pooledBalanceStroops);
$('surplusStroops').textContent = fmtInt(C.surplusStroops);
requestAnimationFrame(() => {
  $('reconLiab').style.width = (Number(C.totalLiabilitiesStroops) / Number(C.pooledBalanceStroops) * 100) + '%';
  $('reconPool').style.width = '100%';
});

/* ---------- cumulative chart ---------- */
const cumulative = [];
{
  let run = 0n;
  for (const d of D.deposits) { run += BigInt(d.amountStroops); cumulative.push(Number(run) / 1e7); }
}
const canvas = $('chart'), ctx = canvas.getContext('2d');
canvas.width = 1440; canvas.height = 680; // retina backing store, CSS scales it
const CHART_MS = 2600;
const chartStart = performance.now() - CHART_MS; // full curve on first paint
function drawChart(now) {
  const t = Math.min(1, (now - chartStart) / CHART_MS);
  const shown = Math.max(2, Math.floor(cumulative.length * (1 - Math.pow(1 - t, 2))));
  const W = canvas.width, H = canvas.height, padL = 8, padR = 14, padT = 18, padB = 10;
  const maxY = cumulative[cumulative.length - 1] * 1.06;
  const x = i => padL + (W - padL - padR) * i / (cumulative.length - 1);
  const y = v => H - padB - (H - padT - padB) * v / maxY;
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,255,255,.13)'; ctx.lineWidth = 1;
  for (let g = 1; g <= 3; g++) {
    const gy = padT + (H - padT - padB) * g / 4;
    ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(W - padR, gy); ctx.stroke();
  }
  const grad = ctx.createLinearGradient(0, padT, 0, H);
  grad.addColorStop(0, 'rgba(61,220,151,.5)'); grad.addColorStop(1, 'rgba(61,220,151,.02)');
  ctx.beginPath(); ctx.moveTo(x(0), y(cumulative[0]));
  for (let i = 1; i < shown; i++) ctx.lineTo(x(i), y(cumulative[i]));
  ctx.lineTo(x(shown - 1), H - padB); ctx.lineTo(x(0), H - padB); ctx.closePath();
  ctx.fillStyle = grad; ctx.fill();
  ctx.beginPath(); ctx.moveTo(x(0), y(cumulative[0]));
  for (let i = 1; i < shown; i++) ctx.lineTo(x(i), y(cumulative[i]));
  ctx.strokeStyle = '#3ddc97'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.stroke();
  const pulse = 5 + Math.sin(now / 280) * 2;
  ctx.beginPath(); ctx.arc(x(shown - 1), y(cumulative[shown - 1]), pulse + 5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(61,220,151,.25)'; ctx.fill();
  ctx.beginPath(); ctx.arc(x(shown - 1), y(cumulative[shown - 1]), 5, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff'; ctx.fill();
  $('chartNow').textContent = cumulative[shown - 1].toFixed(5) + ' XLM';
  if (!REDUCED || t < 1) requestAnimationFrame(drawChart);
}
requestAnimationFrame(drawChart);

/* ---------- deposit ticker ---------- */
{
  const items = D.deposits.map((d, i) =>
    '<span class="tickerItem">#' + (i + 1) + ' customer <b>' + d.customerId + '</b> ' +
    '<span class="up">+' + stroopsToXlm(d.amountStroops) + ' XLM</span> to W address</span>').join('');
  $('ticker').innerHTML = items + items;
  if (!REDUCED) {
    let offset = 0, last = performance.now();
    const move = now => {
      offset += (now - last) * 0.055; last = now;
      const half = $('ticker').scrollWidth / 2;
      if (half > 0 && offset >= half) offset -= half;
      $('ticker').style.transform = 'translateX(' + (-offset) + 'px)';
      requestAnimationFrame(move);
    };
    requestAnimationFrame(move);
  }
}

/* ---------- till ---------- */
let invoiceSeq = 1042;
const tillCustomer = $('tillCustomer'), tillAmount = $('tillAmount'), tillAsset = $('tillAsset');
const assetCode = () => (tillAsset && tillAsset.value === 'USDC') ? 'USDC' : 'XLM';
window.__onetillAssetCode = assetCode;
function parseXlmToStroops(text) {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(String(text).trim());
  if (!m) return null;
  return BigInt(m[1]) * 10000000n + BigInt((m[2] || '').padEnd(7, '0') || '0');
}
function customerById(id) { return D.customers.find(c => c.id === id); }
function setChecks(state) {
  document.querySelectorAll('#screenChecks li').forEach(li => {
    li.className = state[li.dataset.check] || '';
  });
}
function tillCustomerId() {
  return Math.min(100, Math.max(1, parseInt(tillCustomer.value, 10) || 7));
}
const CIRCLE_POOL = 'CA5PAGIFV7XLPZ3SSH2566LFDO6G5SPIYTY6YEZ37UQKGXPW4POOUEFB';
function tillPool() { return assetCode() === 'USDC' ? CIRCLE_POOL : D.poolContract; }
function tillWAddress(id) {
  const pool = tillPool();
  if (window.StellarSdk && window.StellarSdk.encodeMuxedContractAddress) {
    return window.StellarSdk.encodeMuxedContractAddress(pool, String(id));
  }
  return customerById(id).wAddress;
}
window.__onetillTillPool = tillPool;
window.__onetillTillWAddress = tillWAddress;
function tillReset(reason) {
  const id = tillCustomerId();
  tillCustomer.value = id;
  const w = tillWAddress(id);
  $('tillWAddress').textContent = w;
  window.__onetillLivePaidTx = null;
  window.__onetillLiveShortTx = null;
  const note = $('tillPoolNote');
  if (note) note.textContent = assetCode() === 'USDC'
    ? 'USDC invoice: this W address derives from the Circle USDC pool ' + CIRCLE_POOL +
      ', not the XLM campaign pool. Scan the QR or pay live below; the customer number rides inside the W address.'
    : 'XLM invoice: this W address derives from the campaign pool ' + D.poolContract +
      '. Scan the QR or pay live below; the customer number rides inside the W address.';
  // QR for this W address and amount is drawn by live.js
  const stroops = parseXlmToStroops(tillAmount.value);
  $('screenAmount').textContent = stroops === null ? 'Enter a valid amount' : stroopsToXlm(stroops) + ' ' + assetCode();
  $('tillAmountLabel').textContent = 'Invoice amount (' + assetCode() + ')';
  $('checkAsset').textContent = assetCode() === 'USDC' ? 'Asset is Circle testnet USDC' : 'Asset is native XLM';
  $('invoiceNo').textContent = 'Invoice ' + invoiceSeq;
  const screen = $('tillScreen');
  screen.classList.remove('paid');
  $('screenState').textContent = 'NOT PAID';
  $('screenMeta').textContent = 'Waiting for an exact deposit to the W address of customer ' + id + '.';
  $('screenReason').textContent = reason || '';
  setChecks({});
}
function tillReject(reason, checks) {
  const screen = $('tillScreen');
  screen.classList.remove('paid', 'shake');
  void screen.offsetWidth;
  screen.classList.add('shake');
  $('screenState').textContent = 'NOT PAID';
  $('screenReason').textContent = reason;
  setChecks(checks);
}
function invoiceStroops() {
  const s = parseXlmToStroops(tillAmount.value);
  if (s === null || s <= 0n) {
    tillReject('Enter a valid invoice amount first, up to 7 decimal places.', {});
    return null;
  }
  return s;
}
$('btnExact').addEventListener('click', () => {
  const s = invoiceStroops(); if (s === null) return;
  const id = tillCustomerId();
  if (String(id) !== tillCustomer.value) tillReset('');
  tillCustomer.value = id;
  $('tillScreen').classList.add('paid');
  $('screenState').textContent = 'PAID';
  $('screenMeta').textContent = 'Exact deposit matched on chain for customer ' + id + '.';
  $('screenReason').textContent = stroopsToXlm(s) + ' ' + assetCode() + ' (' + fmtInt(s.toString()) +
    ' stroops) arrived at the W address. Release the goods.';
  setChecks({ customer: 'ok', asset: 'ok', amount: 'ok', fresh: 'ok' });
});
$('btnFake').addEventListener('click', () => {
  if (invoiceStroops() === null) return;
  tillReject('No matching deposit exists on chain. A screenshot is not a payment, so the screen stays NOT PAID.',
    { customer: 'bad', asset: 'bad', amount: 'bad', fresh: 'bad' });
});
$('btnPartial').addEventListener('click', () => {
  const s = invoiceStroops(); if (s === null) return;
  const got = s > 1n ? s - 1n : s;
  tillReject('Partial payment: ' + stroopsToXlm(got) + ' ' + assetCode() + ' arrived, one stroop short of the invoice. ' +
    'Exact match required, screen stays NOT PAID.',
    { customer: 'ok', asset: 'ok', amount: 'bad', fresh: 'ok' });
});
$('btnReplay').addEventListener('click', () => {
  if (invoiceStroops() === null) return;
  tillReject('Replayed transaction: this deposit was already credited once and is refused a second time. ' +
    'In the campaign, 201 replayed events were refused and credited zero extra stroops.',
    { customer: 'ok', asset: 'ok', amount: 'ok', fresh: 'bad' });
});
$('btnWrongAsset').addEventListener('click', () => {
  if (invoiceStroops() === null) return;
  tillReject('Wrong asset: the deposit arrived in a different asset than ' + (assetCode() === 'USDC' ? 'Circle testnet USDC' : 'native XLM') + '. ' +
    'It does not settle this invoice, screen stays NOT PAID.',
    { customer: 'ok', asset: 'bad', amount: 'ok', fresh: 'ok' });
});
$('btnReset').addEventListener('click', () => { invoiceSeq++; tillReset(''); });
tillCustomer.addEventListener('change', () => tillReset(''));
tillAmount.addEventListener('change', () => tillReset(''));
if (tillAsset) tillAsset.addEventListener('change', () => tillReset('Invoice asset switched to ' + assetCode() + '. QR updated.'));
tillReset('');

/* ---------- SHA 256: SubtleCrypto with a pure JS fallback ---------- */
function sha256Fallback(bytes) {
  const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  let h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  const bitLen = bytes.length * 8;
  const padded = Array.from(bytes); padded.push(0x80);
  while (padded.length % 64 !== 56) padded.push(0);
  for (let i = 7; i >= 0; i--) padded.push(Math.floor(bitLen / Math.pow(2, i * 8)) % 256);
  const w = new Array(64);
  for (let block = 0; block < padded.length; block += 64) {
    for (let i = 0; i < 16; i++) {
      const j = block + i * 4;
      w[i] = ((padded[j] << 24) | (padded[j + 1] << 16) | (padded[j + 2] << 8) | padded[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h = h.map((v, i) => (v + [a, b, c, d, e, f, g, hh][i]) >>> 0);
  }
  const out = new Uint8Array(32);
  h.forEach((v, i) => { out[i * 4] = v >>> 24; out[i * 4 + 1] = v >>> 16; out[i * 4 + 2] = v >>> 8; out[i * 4 + 3] = v; });
  return out;
}
async function sha256(bytes) {
  if (window.crypto && crypto.subtle) {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  }
  return sha256Fallback(bytes);
}
window.__onetillSha256Fallback = sha256Fallback; // exercised by the screenshot check
const enc = new TextEncoder();
const concat = parts => {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const u64be = n => { const b = new Uint8Array(8); let v = BigInt(n);
  for (let i = 7; i >= 0; i--) { b[i] = Number(v & 255n); v >>= 8n; } return b; };
const i128be = n => { const b = new Uint8Array(16); let v = BigInt(n);
  for (let i = 15; i >= 0; i--) { b[i] = Number(v & 255n); v >>= 8n; } return b; };
const hexToBytes = hex => Uint8Array.from(hex.match(/../g).map(h => parseInt(h, 16)));
const bytesToHex = b => Array.from(b).map(x => x.toString(16).padStart(2, '0')).join('');

async function verifyProof(cust) {
  let hash = await sha256(concat([enc.encode('leaf'), u64be(cust.id), i128be(cust.balanceStroops)]));
  let sum = BigInt(cust.balanceStroops);
  const steps = [{ label: 'Leaf: customer ' + cust.id + ' balance ' + fmtInt(cust.balanceStroops) +
    ' stroops', hash: bytesToHex(hash), sum: sum.toString() }];
  for (const step of cust.proof) {
    const sib = hexToBytes(step.hash), sibSum = BigInt(step.sum);
    hash = step.left
      ? await sha256(concat([enc.encode('node'), sib, hash, i128be(sibSum + sum)]))
      : await sha256(concat([enc.encode('node'), hash, sib, i128be(sum + sibSum)]));
    sum += sibSum;
    steps.push({ label: 'Combine with ' + (step.left ? 'left' : 'right') + ' sibling ' +
      shortHash(step.hash) + ' carrying ' + fmtInt(step.sum) + ' stroops',
      hash: bytesToHex(hash), sum: sum.toString() });
  }
  const rootHex = bytesToHex(hash);
  return { steps, rootHex, total: sum,
    ok: rootHex === C.rootHash && sum === BigInt(C.totalLiabilitiesStroops) };
}

/* ---------- ledger ---------- */
const tbody = $('ledgerBody');
function renderLedger(filter) {
  const q = (filter || '').trim().toLowerCase();
  const rows = D.customers.filter(c => !q || String(c.id) === q || c.wAddress.toLowerCase().includes(q));
  tbody.innerHTML = rows.map(c =>
    '<tr data-id="' + c.id + '"><td class="cust">#' + c.id + '</td>' +
    '<td class="addr"><code title="' + c.wAddress + '">' + shortAddr(c.wAddress) + '</code></td>' +
    '<td class="bal">' + stroopsToXlm(c.balanceStroops) + ' XLM<small>' + fmtInt(c.balanceStroops) + ' stroops</small></td>' +
    '<td><button type="button" class="proofBtn" data-proof="' + c.id + '">Verify proof</button></td></tr>').join('');
  $('ledgerCount').textContent = rows.length + (rows.length === 1 ? ' self created customer address' : ' self created customer addresses');
}
renderLedger('');
$('ledgerSearch').addEventListener('input', e => renderLedger(e.target.value));

async function selectCustomer(id) {
  const cust = customerById(id);
  document.querySelectorAll('#ledgerBody tr').forEach(tr =>
    tr.classList.toggle('selected', Number(tr.dataset.id) === id));
  $('proofTitle').textContent = 'Customer ' + id + ' · ' + stroopsToXlm(cust.balanceStroops) + ' XLM';
  $('proofIntro').textContent = 'W address ' + cust.wAddress;
  $('proofIntro').style.wordBreak = 'break-all';
  const verdict = $('proofVerdict');
  verdict.hidden = false; verdict.className = 'proofVerdict';
  verdict.textContent = 'Hashing leaf to root in your browser…';
  $('proofSteps').innerHTML = '';
  const result = await verifyProof(cust);
  $('proofSteps').innerHTML = result.steps.map(s =>
    '<li>' + s.label + '<br><code>' + shortHash(s.hash) + '</code> ' +
    '<span class="stepSum">running sum ' + fmtInt(s.sum) + ' stroops</span></li>').join('');
  document.querySelectorAll('#proofSteps li').forEach((li, i) =>
    setTimeout(() => li.classList.add('show'), 90 * i));
  if (result.ok) {
    verdict.innerHTML = '✓ Proof verified against the anchored root' +
      '<small>Recomputed root ' + shortHash(result.rootHex) + ' matches the root anchored on chain, ' +
      'and the running sum lands on total liabilities of ' + fmtInt(result.total.toString()) +
      ' stroops. Customer ' + id + ' is inside the commitment.</small>';
  } else {
    verdict.className = 'proofVerdict fail';
    verdict.innerHTML = '✕ Proof failed' +
      '<small>Recomputed root ' + shortHash(result.rootHex) + ' does not match the anchored root.</small>';
  }
}
tbody.addEventListener('click', e => {
  const tr = e.target.closest('tr[data-id]');
  if (tr) selectCustomer(Number(tr.dataset.id));
});

/* ---------- evidence ---------- */
const cells = [
  [C.customers, 'W addresses issued, one per self created customer address, all pointing at one pool'],
  [C.deposits, 'deposits credited from public transfer events'],
  [C.inclusionProofsVerified + ' / ' + C.customers, 'inclusion proofs verified against the anchored root'],
  [C.replayDuplicatesRefused, 'replayed events refused on reingestion, zero extra credit'],
  [C.tillAttacks + ' attacks', 'run against the till rule, ' + C.tillFalsePaid + ' false PAID screens'],
  ['Rejected', 'a false Merkle root was refused by the pool contract'],
  ['Muxed id ' + D.killTest.muxedId, 'kill test deposit of ' + stroopsToXlm(D.killTest.amountStroops) +
    ' XLM proved W addresses carry the customer number on chain'],
  ['+' + C.surplusStroops + ' stroops', 'surplus from one plain deposit, classified unallocated, never credited to a customer'],
];
$('evidenceStrip').innerHTML = cells.map(([big, small]) =>
  '<div class="evCell"><strong>' + big + '</strong><span>' + small + '</span></div>').join('');

const links = [
  ['29 Dec hardened judge pool', 'CAEA3S2J7DMSUOLPIU5SWUISZU6YX767DO4LP62FTQMGPRH5Y7P5TUEU', 'contract'],
  ['29 Dec earlier judge pool', 'CBODTFJFCDTNKETC4DUQ5DEA55TGVXUIPB7RIW3JQJ3JMZPZOCRGKNB4', 'contract'],
  ['29 Dec John Samuel guardian pool', 'CD47R5CAD6U7VADRO4LVI7SKTEQFQB252Y23FEKGG6HK5AVSIQXD2OLF', 'contract'],
  ['26 Dec security multisig pool', 'CDEJ7CE7V24FF6OKUXW5R5PNUS2UR3W6VD4KXOGEJR4QUGPXVOHM4SCW', 'contract'],
  ['26 Dec quarantine refund tx REFUNDED', 'c93180fc27e224c70f1eafb790bf7723f9e472133fc87322584ab6e5eb5d9eed'],
  ['26 Dec external customer run pool', 'CCIB23PKJZH5ODEBAYZGJVQZH6WWB5RRTABLKHKXRGP4EG4XIAO3UCJ5', 'contract'],
  ['26 Dec final judge pool', 'CB7UDDM5HGZPJ7I57KWBUNUT3TU4IPAU4BMAPPDOP4AAXDETDELBUM5U', 'contract'],
  ['26 Dec live exact PAID tx', '9ef5550de9195a8cc7aebd9833e465144b4ee03e2171cde522c0743e1ce69f00'],
  ['26 Dec live one stroop short NOT PAID tx', 'b6727b2f0e99d74101f66e6f6316eb26ce380f61cf09c05f5f7eab3a82fb5227'],
  ['25 Dec judge pool', 'CBQATBRHWH5QY4DYBDZPXSCN7GQVTB7366VI7D5IWEZKIN3WHTBKFXG4', 'contract'],
  ['25 Dec Circle USDC epoch pool', 'CA5PAGIFV7XLPZ3SSH2566LFDO6G5SPIYTY6YEZ37UQKGXPW4POOUEFB', 'contract'],
  ['25 Dec Circle USDC acquisition tx', '188258e837eaeabcb0d53bf5877d4f16764990ca0fe8e3c84735de17e9dc4010'],
  ['25 Dec test issued USDC epoch pool', 'CAFCWUVULEF5JDP2PJ5AY6IQAAAWWKLWW7KGCH4KGURKTNGZICUMFW3G', 'contract'],
  ['25 Dec live exact PAID tx', '8a18b934dad0622f18a9a11f7092e2c0aa88493bc56b95b982ae55248378c7d1'],
  ['25 Dec one stroop short tx', '716fc37bffa25b8008ed979263708d55a086ec3b34ef7628a5006a8677913a0c'],
  ['14 Dec campaign anchor transaction', C.anchorTx],
  ['14 Dec campaign withdrawal transaction', C.withdrawalTx],
  ['14 Dec campaign plain unallocated deposit', C.plainDepositTx],
  ['14 Dec kill test transaction', D.killTest.txHash],
  ...C.sampleDepositTxs.slice(0, 3).map((h, i) => ['14 Dec campaign sample deposit ' + (i + 1) + ' of ' + C.depositTxCount, h]),
];
$('evidenceLinks').innerHTML =
  links.map(([label, hash, kind]) =>
    '<a target="_blank" rel="noopener" href="' + EXPLORER + '/' + (kind || 'tx') + '/' + hash + '">' + label + ' · ' + shortHash(hash) + ' ↗</a>').join('') +
  '<a target="_blank" rel="noopener" href="' + EXPLORER + '/contract/' + D.poolContract + '">14 Dec campaign pool contract · ' + shortAddr(D.poolContract) + ' ↗</a>' +
  '<a href="verify.html">Hosted verifier snapshot · 105 of 105 checks ↗</a>' +
  '<a target="_blank" rel="noopener" href="https://github.com/Godson-droid/onetill/blob/main/docs/MCP-TRANSCRIPT.md">MCP transcript · 26 Dec ↗</a>' +
  '<a target="_blank" rel="noopener" href="https://github.com/Godson-droid/onetill/blob/main/docs/X402-STYLE-RECEIPT.md">x402 style 402 receipt · 26 Dec ↗</a>' +
  '<a target="_blank" rel="noopener" href="https://github.com/Godson-droid/onetill/blob/main/docs/EXPECTED-JUDGE-TRANSCRIPT.md">Expected judge transcript ↗</a>';

/* ---------- sidebar active section follows scroll ---------- */
{
  const links = document.querySelectorAll('.sideNav a');
  const byId = {};
  links.forEach(a => { byId[a.getAttribute('href').slice(1)] = a; });
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting && byId[entry.target.id]) {
        links.forEach(a => a.classList.toggle('active', a === byId[entry.target.id]));
      }
    }
  }, { rootMargin: '-30% 0px -55% 0px' });
  ['solvency', 'till', 'ledger', 'evidence', 'market', 'limits'].forEach(id => {
    const el = $(id);
    if (el) observer.observe(el);
  });
}

'use strict';
/* OneTill live till, added 25 December 2026.
   The QR code is a real scannable code encoding a SEP-7 payment URI
   for the customer W address and the exact invoice amount. The live
   buttons generate an ephemeral testnet payer key in this browser
   only (never stored, never shown, never sent anywhere), fund it from
   Friendbot, send a real native SAC transfer to the W address on
   Stellar testnet, then read the transfer event back from the public
   Soroban RPC and flip the till only on an exact match of pool,
   customer, asset and amount. A fake screenshot and a one stroop
   short live payment stay NOT PAID. */
(function () {
  const D = window.ONETILL;
  const $ = id => document.getElementById(id);
  const RPC_URL = 'https://soroban-testnet.stellar.org';
  const EXPLORER = 'https://stellar.expert/explorer/testnet';
  const MAX_LIVE_STROOPS = 1000000000n; // 100 unit cap for the demo payer
  const CIRCLE_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
  const CIRCLE_SAC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
  const CIRCLE_POOL = 'CA5PAGIFV7XLPZ3SSH2566LFDO6G5SPIYTY6YEZ37UQKGXPW4POOUEFB';
  const assetCode = () => {
    const el = $('tillAsset');
    return el && el.value === 'USDC' ? 'USDC' : 'XLM';
  };

  const stroopsToXlm = s => {
    const v = BigInt(s);
    return (v / 10000000n).toString() + '.' + (v % 10000000n).toString().padStart(7, '0');
  };
  function parseXlmToStroops(text) {
    const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(String(text).trim());
    if (!m) return null;
    return BigInt(m[1]) * 10000000n + BigInt((m[2] || '').padEnd(7, '0') || '0');
  }
  function invoice() {
    const id = Math.min(100, Math.max(1, parseInt($('tillCustomer').value, 10) || 7));
    const asset = assetCode();
    const pool = asset === 'USDC' ? CIRCLE_POOL : D.poolContract;
    // W address must derive from the pool for the selected asset: the
    // Circle USDC pool in USDC mode, never the XLM campaign pool.
    const wAddress = window.StellarSdk && window.StellarSdk.encodeMuxedContractAddress
      ? window.StellarSdk.encodeMuxedContractAddress(pool, String(id))
      : (D.customers.find(c => c.id === id) || {}).wAddress;
    const cust = { id, wAddress };
    const stroops = parseXlmToStroops($('tillAmount').value);
    return { id, cust, stroops, asset, pool };
  }
  function sep7Uri(destination, stroops, asset) {
    const params = new URLSearchParams({
      destination,
      amount: stroopsToXlm(stroops),
      asset_code: asset,
      network_passphrase: 'Test SDF Network ; September 2015',
    });
    if (asset === 'USDC') params.set('asset_issuer', CIRCLE_ISSUER);
    return 'web+stellar:pay?' + params.toString();
  }

  /* ---------- scannable QR encoding the SEP-7 URI ---------- */
  function drawQr() {
    const { cust, stroops, asset } = invoice();
    const canvas = $('payQr');
    const uriEl = $('sep7Uri');
    if (!cust || stroops === null || stroops <= 0n) {
      uriEl.textContent = 'Enter a valid amount to generate the payment QR.';
      uriEl.removeAttribute('href');
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      window.__onetillQrUri = null;
      return;
    }
    const uri = sep7Uri(cust.wAddress, stroops, asset);
    const qr = window.qrcode(0, 'M'); // auto version, medium correction
    qr.addData(uri);
    qr.make();
    const count = qr.getModuleCount();
    const quiet = 4;
    const scale = Math.max(2, Math.floor(canvas.width / (count + quiet * 2)));
    const size = (count + quiet * 2) * scale;
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#07120d';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
      }
    }
    canvas.setAttribute('aria-label',
      'Scannable QR code encoding a SEP-7 payment URI for customer ' + cust.id +
      ', ' + stroopsToXlm(stroops) + ' ' + asset + ' to their W address');
    uriEl.textContent = uri;
    uriEl.href = uri;
    window.__onetillQrUri = uri;
    window.__onetillQrModules = count;
  }
  $('tillCustomer').addEventListener('change', drawQr);
  $('tillCustomer').addEventListener('input', drawQr);
  $('tillAmount').addEventListener('change', drawQr);
  $('tillAmount').addEventListener('input', drawQr);
  const assetEl = $('tillAsset');
  if (assetEl) assetEl.addEventListener('change', drawQr);
  drawQr();

  /* ---------- live testnet deposit ---------- */
  const seenTx = new Set();
  let payer = null; // ephemeral Keypair, memory only
  let busy = false;

  function logStatus(html) { $('liveStatus').innerHTML = html; }
  function setChecks(state) {
    document.querySelectorAll('#screenChecks li').forEach(li => {
      li.className = state[li.dataset.check] || '';
    });
  }
  function reject(reason, checks) {
    const screen = $('tillScreen');
    screen.classList.remove('paid', 'shake');
    void screen.offsetWidth;
    screen.classList.add('shake');
    $('screenState').textContent = 'NOT PAID';
    $('screenReason').textContent = reason;
    setChecks(checks || {});
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function ensurePayer(Sdk, server) {
    if (payer) {
      try { await server.getAccount(payer.publicKey()); return payer; } catch { payer = null; }
    }
    payer = Sdk.Keypair.random();
    logStatus('Generated an ephemeral testnet payer in your browser ' +
      '<code>' + payer.publicKey().slice(0, 8) + '…' + payer.publicKey().slice(-6) + '</code>. ' +
      'Funding it from Friendbot…');
    const r = await fetch('https://friendbot.stellar.org/?addr=' +
      encodeURIComponent(payer.publicKey()));
    if (!r.ok) throw new Error('Friendbot funding failed with status ' + r.status);
    for (let i = 0; i < 30; i++) {
      try { await server.getAccount(payer.publicKey()); return payer; }
      catch { await sleep(2000); }
    }
    throw new Error('Friendbot funded account never appeared on RPC');
  }

  function parseEvents(Sdk, got, txHash) {
    const out = [];
    const groups = (got.events && got.events.contractEventsXdr) || [];
    groups.flat().forEach((ev, i) => {
      try {
        const field = (obj, name) => (typeof obj[name] === 'function' ? obj[name]() : obj[name]);
        const v0 = field(field(ev, 'body'), 'v0');
        const topics = field(v0, 'topics').map(t => String(Sdk.scValToNative(t)));
        const data = Sdk.scValToNative(field(v0, 'data'));
        if (topics[0] !== 'transfer') return;
        out.push({
          txHash, eventIndex: i,
          from: topics[1], to: topics[2], asset: topics[3],
          amount: data && typeof data === 'object' && 'amount' in data ? BigInt(data.amount) : BigInt(data),
          muxedId: data && typeof data === 'object' && 'to_muxed_id' in data
            ? BigInt(data.to_muxed_id) : null,
        });
      } catch { /* malformed event never credits */ }
    });
    return out;
  }

  async function livePay(shortByOneStroop) {
    if (busy) return;
    const { id, cust, stroops, asset, pool } = invoice();
    if (!cust || !cust.wAddress || stroops === null || stroops <= 1n) {
      reject('Enter a valid invoice amount first, above one stroop.', {});
      return;
    }
    if (stroops > MAX_LIVE_STROOPS) {
      reject('Live demo is capped at 100 ' + asset + ' of testnet funds. Lower the invoice amount.', {});
      return;
    }
    if (!window.StellarSdk) {
      reject('Stellar SDK failed to load, so no live payment was sent. Screen stays NOT PAID.', {});
      return;
    }
    busy = true;
    $('btnLiveExact').disabled = true;
    $('btnLiveShort').disabled = true;
    const payStroops = shortByOneStroop ? stroops - 1n : stroops;
    try {
      const Sdk = window.StellarSdk;
      const server = new Sdk.rpc.Server(RPC_URL);
      const kp = await ensurePayer(Sdk, server);
      logStatus('Sending a real testnet SAC transfer of <strong>' + stroopsToXlm(payStroops) +
        ' ' + asset + '</strong> to the W address of customer ' + id + ' on pool ' + pool.slice(0, 8) + '…' + pool.slice(-6) + '…');
      if (asset === 'USDC' && !window.__onetillUsdcReady) {
        const usdc = new Sdk.Asset('USDC', CIRCLE_ISSUER);
        const submitClassic = async (ops, label) => {
          logStatus(label + '…');
          const acct = await server.getAccount(kp.publicKey());
          const b = new Sdk.TransactionBuilder(acct, {
            fee: '1000000', networkPassphrase: Sdk.Networks.TESTNET,
          });
          ops.forEach(op => b.addOperation(op));
          const txc = b.setTimeout(180).build();
          txc.sign(kp);
          const sentc = await server.sendTransaction(txc);
          if (sentc.status === 'ERROR') throw new Error(label + ' rejected by RPC');
          for (let i = 0; i < 60; i++) {
            await sleep(700);
            const gotc = await server.getTransaction(sentc.hash);
            if (gotc.status === 'SUCCESS') return sentc.hash;
            if (gotc.status !== 'NOT_FOUND') throw new Error(label + ' did not succeed: ' + gotc.status);
          }
          throw new Error(label + ' never landed');
        };
        await submitClassic([Sdk.Operation.changeTrust({ asset: usdc })],
          'Adding a Circle testnet USDC trustline to the ephemeral payer');
        const acqHash = await submitClassic([Sdk.Operation.pathPaymentStrictSend({
          sendAsset: Sdk.Asset.native(), sendAmount: '5',
          destination: kp.publicKey(), destAsset: usdc, destMin: '1', path: [],
        })], 'Acquiring Circle testnet USDC on the Stellar testnet DEX, 5 XLM path payment');
        window.__onetillUsdcReady = true;
        window.__onetillUsdcAcquisitionTx = acqHash;
        logStatus('Circle testnet USDC acquired, acquisition ' +
          '<a target="_blank" rel="noopener" href="' + EXPLORER + '/tx/' + acqHash + '">' +
          acqHash.slice(0, 10) + '… ↗</a>. Sending the invoice payment…');
      }
      const account = await server.getAccount(kp.publicKey());
      const sac = new Sdk.Contract(asset === 'USDC' ? CIRCLE_SAC : D.sac);
      let tx = new Sdk.TransactionBuilder(account, {
        fee: '1000000', networkPassphrase: Sdk.Networks.TESTNET,
      }).addOperation(sac.call(
        'transfer',
        new Sdk.Address(kp.publicKey()).toScVal(),
        new Sdk.Address(cust.wAddress).toScVal(),
        Sdk.nativeToScVal(payStroops, { type: 'i128' }),
      )).setTimeout(180).build();
      tx = await server.prepareTransaction(tx);
      tx.sign(kp);
      const sent = await server.sendTransaction(tx);
      if (sent.status === 'ERROR') throw new Error('RPC rejected the transaction');
      logStatus('Transaction submitted, waiting for the ledger… ' +
        '<a target="_blank" rel="noopener" href="' + EXPLORER + '/tx/' + sent.hash + '">' +
        sent.hash.slice(0, 10) + '… ↗</a>');
      let got = null;
      for (let i = 0; i < 60; i++) {
        await sleep(700);
        got = await server.getTransaction(sent.hash);
        if (got.status !== 'NOT_FOUND') break;
      }
      if (!got || got.status !== 'SUCCESS') {
        throw new Error('Transaction did not succeed: ' + (got && got.status));
      }
      // Read the event back from the public RPC, independent of the send.
      const reread = await server.getTransaction(sent.hash);
      const events = parseEvents(Sdk, reread, sent.hash);
      const match = events.find(e => e.to === pool);
      const txLink = '<a target="_blank" rel="noopener" href="' + EXPLORER + '/tx/' +
        sent.hash + '">tx ' + sent.hash.slice(0, 10) + '… ↗</a>';
      if (!match) {
        reject('Live transaction landed but no transfer event to this pool was read back. ' +
          'Screen stays NOT PAID.', { customer: 'bad', asset: 'bad', amount: 'bad', fresh: 'ok' });
        logStatus('Read back from public RPC at ledger ' + reread.ledger + ': no pool transfer event. ' + txLink);
        return;
      }
      const checks = {
        customer: match.muxedId === BigInt(id) ? 'ok' : 'bad',
        asset: (asset === 'USDC'
          ? (String(match.asset).includes('USDC') || String(match.asset).includes(CIRCLE_ISSUER))
          : match.asset === 'native') ? 'ok' : 'bad',
        amount: match.amount === stroops ? 'ok' : 'bad',
        fresh: seenTx.has(sent.hash) ? 'bad' : 'ok',
      };
      logStatus('Read back from public RPC at ledger ' + reread.ledger + ': transfer event to pool ' + pool + ', ' +
        'muxed customer ' + String(match.muxedId) + ', ' + stroopsToXlm(match.amount) +
        ' ' + asset + ', asset ' + match.asset + '. ' + txLink);
      if (checks.customer === 'ok' && checks.asset === 'ok' &&
          checks.amount === 'ok' && checks.fresh === 'ok') {
        seenTx.add(sent.hash);
        $('tillScreen').classList.add('paid');
        $('screenState').textContent = 'PAID';
        $('screenMeta').textContent = 'Live testnet deposit matched on chain for customer ' + id + '.';
        $('screenReason').textContent = stroopsToXlm(match.amount) + ' ' + asset + ' arrived at the W address ' +
          'and the transfer event was read back from the public RPC. Release the goods.';
        setChecks(checks);
        window.__onetillLivePaidTx = sent.hash;
      } else {
        seenTx.add(sent.hash);
        const why = checks.amount !== 'ok'
          ? 'Live payment was ' + stroopsToXlm(match.amount) + ' ' + asset + ', one stroop short of the ' +
            stroopsToXlm(stroops) + ' ' + asset + ' invoice. Exact match required, screen stays NOT PAID.'
          : 'Live payment did not match this invoice exactly. Screen stays NOT PAID.';
        reject(why, checks);
        window.__onetillLiveShortTx = sent.hash;
      }
    } catch (err) {
      reject('Live payment failed before a matching deposit landed: ' +
        String((err && err.message) || err) + '. Screen stays NOT PAID.', {});
      logStatus('No matching live deposit. Check connection and try again; the payer key stays ' +
        'in this browser tab only.');
    } finally {
      busy = false;
      $('btnLiveExact').disabled = false;
      $('btnLiveShort').disabled = false;
    }
  }
  $('btnLiveExact').addEventListener('click', () => livePay(false));
  $('btnLiveShort').addEventListener('click', () => livePay(true));
})();

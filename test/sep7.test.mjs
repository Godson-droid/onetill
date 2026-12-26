// SEP-7 payment URI tests, added 25 December 2026. The till QR encodes
// exactly this string; a wrong amount format or a missing network
// passphrase would make a scanned payment settle the wrong invoice or
// land on the wrong network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sep7PayUri } from '../src/sep7.mjs';
import { wAddress } from '../src/onetill.mjs';

const POOL = 'CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID';

test('sep7 uri carries W destination, exact amount, native asset, testnet', () => {
  const dest = wAddress(POOL, 7);
  const uri = sep7PayUri({ destination: dest, amountStroops: 25000000n });
  const url = new URL(uri);
  assert.equal(url.protocol, 'web+stellar:');
  assert.equal(url.pathname, 'pay');
  assert.equal(url.searchParams.get('destination'), dest);
  assert.equal(url.searchParams.get('amount'), '2.5000000');
  assert.equal(url.searchParams.get('asset_code'), 'XLM');
  assert.equal(url.searchParams.get('asset_issuer'), null);
  assert.equal(url.searchParams.get('memo'), null);
  assert.equal(url.searchParams.get('network_passphrase'), 'Test SDF Network ; September 2015');
});

test('sep7 amount formatting is exact to the stroop', () => {
  const dest = wAddress(POOL, 42);
  assert.match(sep7PayUri({ destination: dest, amountStroops: 1n }), /amount=0\.0000001/);
  assert.match(sep7PayUri({ destination: dest, amountStroops: '104109000' }), /amount=10\.4109000/);
  assert.match(sep7PayUri({ destination: dest, amountStroops: 1000000000n }), /amount=100\.0000000/);
});

test('sep7 uri refuses missing destination and non positive amounts', () => {
  assert.throws(() => sep7PayUri({ amountStroops: 1n }), TypeError);
  assert.throws(() => sep7PayUri({ destination: 'W', amountStroops: 0n }), RangeError);
  assert.throws(() => sep7PayUri({ destination: 'W', amountStroops: -5n }), RangeError);
  assert.throws(() => sep7PayUri({ destination: 'W', amountStroops: '1.5' }), TypeError);
});

test('sep7 uri supports Circle testnet USDC with official issuer', () => {
  const uri = sep7PayUri({
    destination: wAddress(POOL, 3), amountStroops: 5000000n,
    assetCode: 'USDC', assetIssuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  });
  const url = new URL(uri);
  assert.equal(url.searchParams.get('asset_code'), 'USDC');
  assert.equal(url.searchParams.get('asset_issuer'),
    'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
});

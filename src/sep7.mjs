// SEP-7 payment URI for a OneTill invoice, added 25 December 2026.
// The QR code on the till encodes exactly this string, so scanning it
// with a SEP-7 wallet pre fills destination and amount. Destination is
// the customer W address, which carries the customer number inside it,
// so no memo is needed and none is set. Honest limit: a wallet that
// does not understand muxed contract destinations cannot pay from the
// QR alone; the live testnet button on the page is the guaranteed path.
const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

export function sep7PayUri({ destination, amountStroops, assetCode = 'XLM', assetIssuer = null, msg = null } = {}) {
  if (typeof destination !== 'string' || destination.length === 0) {
    throw new TypeError('destination required');
  }
  let stroops;
  try { stroops = BigInt(amountStroops); } catch { throw new TypeError('amountStroops must be an integer'); }
  if (stroops <= 0n) throw new RangeError('amount must be positive');
  const whole = stroops / 10000000n;
  const frac = (stroops % 10000000n).toString().padStart(7, '0');
  const amount = `${whole}.${frac}`;
  const params = new URLSearchParams({
    destination,
    amount,
    asset_code: assetCode,
    network_passphrase: TESTNET_PASSPHRASE,
  });
  if (assetIssuer) params.set('asset_issuer', assetIssuer);
  if (msg) params.set('msg', msg);
  return `web+stellar:pay?${params.toString()}`;
}

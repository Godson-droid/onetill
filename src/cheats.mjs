// One click cheat panel core, added 25 December 2026.
// Every cheat a customer or staff member might try at the till, run
// against the real matcher and inspector, with a genuine payment as
// control. The CLI prints this as a table; the interface can render
// the same structured results. A cheat that pays fails the panel.
import { matchInvoice } from './onetill.mjs';
import { inspectPayment } from './inspector.mjs';
import { appendReceipt, seenTxHashes, verifyReceiptLog } from './receipt-log.mjs';

export const CHEAT_POOL = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const OTHER_POOL = 'CA7CDRXC2TAP7YNRAZS6UYMTD3MDU5TUJCENDB7NIGMHGMCJUJEFIDJY';

export function runCheatPanel() {
  const invoice = {
    customerId: 7, asset: 'native', amount: 500n,
    issuedAtLedger: 80, expiresAtLedger: 100, poolContractId: CHEAT_POOL,
  };
  const expectation = { ...invoice, memo: 'INV-7' };
  const good = {
    txHash: 'genuine', eventIndex: 0, from: 'GCUSTOMER', to: CHEAT_POOL,
    asset: 'native', amount: 500n, muxedId: 7n, ledger: 90,
  };
  const obs = (events, over = {}) => ({ txHash: 'cheat', ledger: 90, memo: 'INV-7', events, ...over });
  const cases = [];
  const add = (name, verdict, paid) => cases.push({ name, verdict, paid, refused: !paid });

  // Control first: the genuine payment must pay, or refusal means nothing.
  const control = inspectPayment(obs([good], { txHash: 'genuine' }), expectation);
  cases.push({ name: 'genuine exact payment (control)', verdict: control.verdict, paid: control.paid, refused: !control.paid, control: true });

  const till = (name, events, seen = new Set()) => {
    const r = matchInvoice(invoice, events, seen);
    add(name, r.paid ? 'PAID' : r.reasons[0].toUpperCase(), r.paid);
  };
  const inspect = (name, observation, seen = new Set()) => {
    const r = inspectPayment(observation, expectation, seen);
    add(name, r.verdict, r.paid);
  };

  till('replayed transaction', [good], new Set(['genuine']));
  till('partial payment 499 of 500', [{ ...good, txHash: 'c1', amount: 499n }]);
  till('overpayment 501 of 500', [{ ...good, txHash: 'c2', amount: 501n }]);
  till('wrong asset', [{ ...good, txHash: 'c3', asset: 'USDC' }]);
  till('wrong customer', [{ ...good, txHash: 'c4', muxedId: 8n }]);
  till('wrong pool, same customer id', [{ ...good, txHash: 'c5', to: OTHER_POOL }]);
  till('expired invoice', [{ ...good, txHash: 'c6', ledger: 101 }]);
  till('plain wallet, no muxed id', [{ ...good, txHash: 'c7', muxedId: null }]);
  till('fake screenshot, no deposit', []);
  till('split payment 250 plus 250', [
    { ...good, txHash: 'c8a', amount: 250n }, { ...good, txHash: 'c8b', amount: 250n },
  ]);
  inspect('memo mismatch', obs([{ ...good, txHash: 'c9' }], { txHash: 'c9', memo: 'INV-999' }));
  inspect('refund presented as payment', obs(
    [{ ...good, txHash: 'c10', from: CHEAT_POOL, to: 'GCUSTOMER', muxedId: null }],
    { txHash: 'c10' },
  ));
  inspect('no transfer in transaction', obs([], { txHash: 'c11' }));

  // Double pay: first presentation pays and is receipted, second
  // presentation of the same transaction is a duplicate verdict, and
  // the hash chained log proves the first receipt was not edited.
  let log = appendReceipt([], {
    txHash: 'genuine', verdict: 'PAID', customerId: 7, amount: 500n, asset: 'native',
    at: '2026-12-25T00:00:00.000Z',
  });
  inspect('double pay, same tx presented twice',
    obs([good], { txHash: 'genuine' }), seenTxHashes(log));
  const tampered = [{ ...log[0], amount: '500000' }];
  const chain = verifyReceiptLog(log);
  const tamperCheck = verifyReceiptLog(tampered);
  cases.push({
    name: 'receipt log edited after the fact',
    verdict: tamperCheck.ok ? 'UNDETECTED' : 'TAMPER_DETECTED',
    paid: tamperCheck.ok, refused: !tamperCheck.ok,
  });

  const cheats = cases.filter(c => !c.control);
  return {
    cases,
    controlPaid: control.paid,
    cheatsRun: cheats.length,
    cheatsRefused: cheats.filter(c => c.refused).length,
    chainOk: chain.ok,
    pass: control.paid && cheats.every(c => c.refused) && chain.ok,
  };
}

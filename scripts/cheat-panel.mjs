#!/usr/bin/env node
// One click cheat panel: npm run cheat
// Runs every till cheat against the real matcher and inspector, with a
// genuine payment as control. Exits non zero if any cheat pays.
import { runCheatPanel } from '../src/cheats.mjs';

const result = runCheatPanel();
for (const c of result.cases) {
  const mark = c.control ? (c.paid ? 'PAID   ' : 'BROKEN ') : (c.refused ? 'REFUSED' : 'PAID!! ');
  console.log(`${mark}  ${c.name.padEnd(38)} ${c.verdict}`);
}
console.log(`\ncontrol paid: ${result.controlPaid}, cheats refused ${result.cheatsRefused}/${result.cheatsRun}, receipt chain ok: ${result.chainOk}`);
console.log(result.pass ? 'CHEAT PANEL PASS' : 'CHEAT PANEL FAIL');
process.exit(result.pass ? 0 : 1);

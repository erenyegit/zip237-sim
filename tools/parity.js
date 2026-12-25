#!/usr/bin/env node
// Compare zip237-sim against values dumped from Zebra's zebra-chain
// (see parity/ for the Rust dumper). Usage: node tools/parity.js zebra.csv
import { readFileSync } from 'node:fs';
import {
  NETWORKS, halving, scheduledBlockSubsidy, fractionNumerator, cumulativeScheduled,
  ceilFraction, nsmFeeContribution, nsmReissuanceHeight, simulate, simulateFast,
} from '../src/zip237.js';

// Row counts the dumper in parity/ writes; a truncated or partial file fails.
const EXPECTED = { meta: 2, height: 10_280, cumulative: 1_470, additional: 40_000, fee: 10_000, chain: 24 };

const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map((l) => l.split(','));
const counts = {};
const failures = [];
const check = (kind, ok, detail) => {
  counts[kind] = counts[kind] ?? { ok: 0, fail: 0 };
  if (ok) counts[kind].ok++;
  else { counts[kind].fail++; if (failures.length < 30) failures.push(`${kind}: ${detail}`); }
};

const chain = [];
for (const r of rows) {
  const [kind] = r;
  if (kind === 'chain') { chain.push(r.slice(1).map(Number)); continue; }
  const net = NETWORKS[r[1]];
  const R = nsmReissuanceHeight(net);
  if (kind === 'meta') {
    const [nu7, blossom, rz, initial] = r.slice(2).map(Number);
    check('meta', nu7 === net.nu7 && blossom === net.blossom && rz === R && initial === net.initialNsmValueBalance,
      `${r[1]} zebra nu7=${nu7} blossom=${blossom} R=${rz} init=${initial}; ours nu7=${net.nu7} blossom=${net.blossom} R=${R} init=${net.initialNsmValueBalance}`);
  } else if (kind === 'h') {
    const [h, k, sched, num] = r.slice(2).map(Number);
    const mine = [halving(h, net), scheduledBlockSubsidy(h, net), fractionNumerator(h, net)];
    check('height', mine[0] === k && mine[1] === sched && mine[2] === num, `${r[1]} h=${h} zebra=${[k, sched, num]} ours=${mine}`);
  } else if (kind === 'cum') {
    const [h, c] = [Number(r[2]), BigInt(r[3])];
    const mine = cumulativeScheduled(h, net);
    check('cumulative', mine === c, `${r[1]} h=${h} zebra=${c} ours=${mine}`);
  } else if (kind === 'add') {
    const [h, bal, add] = r.slice(2).map(Number);
    const mine = h >= R ? ceilFraction(bal, fractionNumerator(h, net)) : 0;
    check('additional', mine === add, `${r[1]} h=${h} bal=${bal} zebra=${add} ours=${mine}`);
  } else if (kind === 'fee') {
    const [fee, c] = [Number(r[2]), Number(r[3])];
    check('fee', nsmFeeContribution(fee) === c, `fee=${fee} zebra=${c} ours=${nsmFeeContribution(fee)}`);
  } else {
    check('unknown', false, `unknown row kind ${kind}`);
  }
}

// Block-by-block NSM value balance: run both engines to each checkpoint.
for (const [fee, h, nsm, cumAdd] of chain) {
  const o = { network: 'mainnet', endHeight: h, feesPerDay: fee * 3456, sampleEvery: 1e9 };
  const r = simulate(o);
  const f = simulateFast(o);
  check('chain', r.final.nsm === nsm && r.final.cumAdditional === cumAdd && f.final.nsm === nsm && f.final.cumAdditional === cumAdd,
    `fee/block=${fee} h=${h} zebra nsm=${nsm} add=${cumAdd}; reference nsm=${r.final.nsm} add=${r.final.cumAdditional}; fast nsm=${f.final.nsm} add=${f.final.cumAdditional}`);
}

let total = 0;
let bad = 0;
for (const [k, v] of Object.entries(counts)) {
  console.log(`${k.padEnd(11)} ${String(v.ok).padStart(6)} match  ${String(v.fail).padStart(4)} differ`);
  total += v.ok + v.fail;
  bad += v.fail;
}
for (const [k, n] of Object.entries(EXPECTED)) {
  const got = (counts[k]?.ok ?? 0) + (counts[k]?.fail ?? 0);
  if (got !== n) { bad++; failures.push(`${k}: expected ${n} rows, found ${got}`); }
}
if (failures.length) console.log('\nFirst differences:\n' + failures.join('\n'));
console.log(`\n${total} comparisons, ${bad} differences`);
process.exit(bad ? 1 : 0);

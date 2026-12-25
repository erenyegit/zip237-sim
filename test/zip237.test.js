// Checks against numbers stated in ZIP 237, ZIP 259 and the chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NETWORKS, COIN, MAX_MONEY, halving, postNu7HalvingHeight, scheduledBlockSubsidy,
  cumulativeScheduled, fractionNumerator, ceilFraction, nsmFeeContribution,
  nsmReissuanceHeight, referenceSubsidy, perDayShare, stateBeforeNu7, simulate,
  TIME_ANCHORS, heightToTime, timeToHeight,
} from '../src/zip237.js';

const M = NETWORKS.mainnet;
const T = NETWORKS.testnet;

test('ZIP 237: scheduled issuance through the last pre-NU6 height', () => {
  assert.equal(cumulativeScheduled(2_726_399, M), 1_575_000_000_000_000n);
  assert.equal(cumulativeScheduled(2_975_999, T), 1_603_125_000_000_000n);
});

test('ZIP 237: INITIAL_NSM_VALUE_BALANCE = scheduled - issued at H', () => {
  assert.equal(1_575_000_000_000_000 - 1_574_963_141_554_480, M.initialNsmValueBalance);
  assert.equal(1_603_125_000_000_000 - 1_603_069_231_585_043, T.initialNsmValueBalance);
});

test('ZIP 237: BLOCK_SUBSIDY_FRACTION numerators', () => {
  assert.equal(fractionNumerator(M.nu7 - 1, M), 4126);
  assert.equal(fractionNumerator(M.nu7, M), 1375);
});

test('ZIP 237: third halving after NU7 at 6,132,390 on Mainnet', () => {
  assert.equal(postNu7HalvingHeight(3, M), 6_132_390);
  assert.equal(halving(6_132_389, M), 2);
  assert.equal(halving(6_132_390, M), 3);
  // ZIP 237 table: 13,219,200 - 2A and 13,428,000 - 2A.
  assert.equal(postNu7HalvingHeight(3, M), 13_219_200 - 2 * M.nu7);
  assert.equal(postNu7HalvingHeight(3, T), 13_428_000 - 2 * T.nu7);
});

test('ZIP 237 / ZIP 259: NSM_REISSUANCE_HEIGHT', () => {
  assert.equal(nsmReissuanceHeight(M), 8_939_664);
  assert.equal(nsmReissuanceHeight(T), 7_305_222);
});

test('ZIP 237: rounded reference subsidy around the reissuance height', () => {
  assert.equal(scheduledBlockSubsidy(8_939_663, M), 26_041_666);
  assert.equal(referenceSubsidy(8_939_663, M), 26_041_667);
  assert.equal(referenceSubsidy(8_939_664, M), 26_041_663);
});

test('ZIP 237: reissuance height is the first qualifying height (brute force check)', () => {
  const R = nsmReissuanceHeight(M);
  for (let h = R - 50; h < R; h++) assert.ok(referenceSubsidy(h, M) >= scheduledBlockSubsidy(h, M));
  assert.ok(referenceSubsidy(R, M) < scheduledBlockSubsidy(R, M));
});

test('Chain: current scheduled subsidy is 0.52083333 ZEC (block 3,695,115)', () => {
  assert.equal(scheduledBlockSubsidy(3_695_115, M), 52_083_333);
});

test('ZIP 237 rationale: 100,000 ZEC gives 0.01375 ZEC extra per block', () => {
  assert.equal(ceilFraction(100_000 * COIN, 1375), 1_375_000);
});

test('ZIP 237 rationale: initial reissuance about 0.00005 ZEC per block', () => {
  const add = ceilFraction(M.initialNsmValueBalance, 1375);
  assert.equal(add, 5_069);
  assert.ok(Math.abs(add / COIN - 0.00005) < 0.000001);
});

test('ceilFraction matches BigInt ceiling on random and edge values', () => {
  const big = (n, num) => Number((BigInt(n) * BigInt(num) + 9_999_999_999n) / 10_000_000_000n);
  const vals = [0, 1, 9_999_999_999, 10_000_000_000, 10_000_000_001, MAX_MONEY, MAX_MONEY - 1, 7_272_727, 72_727_272_728];
  let x = 123456789;
  for (let i = 0; i < 20000; i++) { x = (x * 1103515245 + 12345) % 2147483648; vals.push((x * 977_777) % MAX_MONEY); }
  for (const v of vals) for (const num of [1375, 4126]) assert.equal(ceilFraction(v, num), big(v, num), `v=${v} num=${num}`);
});

test('ZIP 235: fee contribution is floor(6 * fees / 10)', () => {
  for (const f of [0, 1, 9, 10, 11, 1000, 12345, 2_100_000_000_000_000]) {
    assert.equal(nsmFeeContribution(f), Number((6n * BigInt(f)) / 10n));
  }
});

test('per-day shares sum exactly to the daily amount', () => {
  for (const perDay of [100 * COIN, 1, 3455, 3457, 123_456_789_012]) {
    let s = 0;
    for (let n = 0; n < 3456 * 3; n++) s += perDayShare(perDay, n);
    assert.equal(s, perDay * 3);
  }
});

test('ZIP 237 invariant: issued + NSM grows by the scheduled subsidy each block', () => {
  const start = stateBeforeNu7(M);
  const end = 9_100_000;
  const r = simulate({ network: 'mainnet', endHeight: end, removalPerDay: 100 * COIN, events: [{ height: 3_700_000, amount: 50_000 * COIN }], sampleEvery: 100_000 });
  const before = start.issued + start.nsm;
  const after = r.final.issued + r.final.nsm;
  assert.equal(after - before, Number(cumulativeScheduled(end, M) - cumulativeScheduled(start.height, M)));
});

test('ZIP 237: with no removals, total issuance falls ~0.68 ZEC short of MAX_MONEY', () => {
  const total = cumulativeScheduled(300_000_000, M);
  const short = (BigInt(MAX_MONEY) - total);
  // Every scheduled zatoshi plus the reissued seed ends in Issued Supply.
  assert.ok(short > 60_000_000n && short < 75_000_000n, `short by ${short} zat`);
});

test('ZIP 237: with no removals, subsidy equals the schedule until reissuance', () => {
  const r = simulate({ network: 'mainnet', endHeight: 8_939_664, sampleEvery: 1_000_000 });
  // Only the seed is reissued from R onward.
  const R = r.reissuanceHeight;
  const i = r.samples.height.indexOf(R);
  assert.equal(r.samples.additional[i], ceilFraction(M.initialNsmValueBalance, 1375));
  assert.equal(r.final.cumAdditional, ceilFraction(M.initialNsmValueBalance, 1375));
});

import { simulateFast } from '../src/zip237.js';

test('simulateFast gives exactly the same result as simulate', () => {
  const configs = [
    { endHeight: 11_000_000, removalPerDay: 100 * COIN, removalFrom: M.nu7, sampleEvery: 50_000 },
    { endHeight: 10_500_000, feesPerDay: 12_345_678, burnPerDay: 7 * COIN + 3, events: [{ height: 3_788_680, amount: 50_000 * COIN }, { height: 9_000_000, amount: 1 }], sampleEvery: 33_333 },
    { endHeight: 12_000_000, start: { height: 3_695_000, nsm: 41_855_074_981, issued: 1_710_510_801_124_487 }, feesPerDay: 1_000_000, burnPerDay: 3455, removalPerDay: 3457, removalFrom: 3_700_001, sampleEvery: 3456 },
  ];
  for (const c of configs) {
    const a = simulate({ network: 'mainnet', ...c });
    const b = simulateFast({ network: 'mainnet', ...c });
    assert.deepEqual(b.final, a.final);
    assert.deepEqual(b.samples, a.samples);
    assert.deepEqual(b.periods, a.periods);
  }
});

test('simulateFast fast-path ceiling matches exact ceiling over long runs', () => {
  // Long post-reissuance runs with odd removal amounts exercise many balances.
  for (const removalPerDay of [1, 99_999_999_999, 100 * COIN + 12_345, 3_456_000_001]) {
    const c = { endHeight: 20_000_000, removalPerDay, removalFrom: M.nu7, sampleEvery: 250_000 };
    const a = simulate({ network: 'mainnet', ...c });
    const b = simulateFast({ network: 'mainnet', ...c });
    assert.deepEqual(b.final, a.final);
    assert.deepEqual(b.samples, a.samples);
  }
});

test('ZIP 237: closed-form constants b, R_max, R_0 and the 2,807,273 offset', () => {
  for (const [net, H2] of [[M, 2_726_400], [T, 2_796_000]]) {
    const A = net.nu7;
    const H3 = postNu7HalvingHeight(3, net);
    const h0 = Math.max(A, H3 + 1);
    const b = scheduledBlockSubsidy(h0, net);
    assert.equal(b, 26_041_666);
    const Rmax = Math.floor(((b - 1) * 1e10) / 1375);
    assert.equal(Rmax, 189_393_927_272_727);
    const R0 = BigInt(MAX_MONEY) - cumulativeScheduled(h0 - 1, net);
    assert.equal(R0, 262_499_975_638_334n - BigInt(A - H2));
    assert.equal(Number((R0 - BigInt(Rmax) + BigInt(b) - 1n) / BigInt(b)), 2_807_273);
    assert.equal(nsmReissuanceHeight(net), H3 + 2_807_274);
  }
});

test('ZIP 237 table: reissuance height formulas 16,026,474 - 2A and 16,235,274 - 2A', () => {
  assert.equal(nsmReissuanceHeight(M), 16_026_474 - 2 * M.nu7);
  assert.equal(nsmReissuanceHeight(T), 16_235_274 - 2 * T.nu7);
});

test('both engines refuse a removal larger than the issued supply', () => {
  const o = { network: 'mainnet', endHeight: 4_000_000, burnPerDay: 100_000_000 * COIN };
  assert.throws(() => simulate(o), /exceeds issued supply/);
  assert.throws(() => simulateFast(o), /exceeds issued supply/);
});

test('both engines refuse non-integer event heights instead of dropping them', () => {
  const o = { network: 'mainnet', endHeight: 3_900_000, events: [{ height: 3_800_000.5, amount: COIN }] };
  assert.throws(() => simulate(o), /invalid removal event/);
  assert.throws(() => simulateFast(o), /invalid removal event/);
});

test('timeToHeight inverts heightToTime on and between anchors, and after them', () => {
  const a = TIME_ANCHORS.mainnet;
  for (const h of [0, 653_600, 1_000_000, 2_726_400, 3_000_000, 3_543_405, 3_600_000, 3_685_000, 3_695_000, 8_939_664, 70_637_610]) {
    assert.equal(timeToHeight(heightToTime(h, a), a), h);
  }
});

// ZIP 237 (Network Sustainability Mechanism: Halving-Preserving Issuance)
// reference simulator core. No dependencies; runs in Node and in the browser.
//
// All amounts are integer zatoshi. Values that fit below 2^53 use Number with
// exact integer arithmetic; one-off sums that can exceed it use BigInt.
//
// Sources: ZIP 237, ZIP 218, ZIP 235, ZIP 233, ZIP 259, ZIP 1018 and the
// Zcash protocol spec § 7.8, cross-checked against Zebra's
// zebra-chain/src/parameters/network/subsidy.rs.

export const COIN = 100_000_000;
export const MAX_MONEY = 21_000_000 * COIN;
export const MAX_BLOCK_SUBSIDY = 1_250_000_000;
export const BLOSSOM_RATIO = 2;
export const NU7_RATIO = 3;
export const LN2_SCALED = 6_931_680_000;
export const FRACTION_DENOMINATOR = 10_000_000_000;
export const NU7_SPACING_SECONDS = 25;
export const BLOCKS_PER_DAY_NU7 = 86_400 / NU7_SPACING_SECONDS; // 3456

export const NETWORKS = {
  mainnet: {
    name: 'Mainnet',
    slowStartInterval: 20_000,
    slowStartShift: 10_000,
    blossom: 653_600,
    nu7: 3_543_405, // ZIP 259
    nu8: 3_685_000, // ZIP 280
    preBlossomHalvingInterval: 840_000,
    postBlossomHalvingInterval: 1_680_000,
    postNu7HalvingInterval: 5_040_000,
    initialNsmValueBalance: 36_858_445_520, // ZIP 237
    lastPreNu6Height: 2_726_399,
  },
  testnet: {
    name: 'Testnet',
    slowStartInterval: 20_000,
    slowStartShift: 10_000,
    blossom: 584_000,
    nu7: 4_465_026, // ZIP 259
    nu8: 4_726_000,
    preBlossomHalvingInterval: 840_000,
    postBlossomHalvingInterval: 1_680_000,
    postNu7HalvingInterval: 5_040_000,
    initialNsmValueBalance: 55_768_414_957,
    lastPreNu6Height: 2_975_999,
  },
};

export function getNetwork(n) {
  const net = typeof n === 'string' ? NETWORKS[n] : n;
  if (!net) throw new Error(`unknown network: ${n}`);
  return net;
}

// § 7.8 Halving(height), with the ZIP 218 post-NU7 era.
export function halving(h, net) {
  if (h < net.slowStartShift) return 0;
  if (h < net.blossom) {
    return Math.floor((h - net.slowStartShift) / net.preBlossomHalvingInterval);
  }
  if (h < net.nu7) {
    const scaledPre = (net.blossom - net.slowStartShift) * BLOSSOM_RATIO;
    return Math.floor((scaledPre + (h - net.blossom)) / net.postBlossomHalvingInterval);
  }
  const scaledPre = (net.blossom - net.slowStartShift) * BLOSSOM_RATIO * NU7_RATIO;
  const scaledPostBlossom = (net.nu7 - net.blossom) * NU7_RATIO;
  return Math.floor((scaledPre + scaledPostBlossom + (h - net.nu7)) / net.postNu7HalvingInterval);
}

// First height at which Halving(h) == k, for k >= 1 in the post-NU7 era.
export function postNu7HalvingHeight(k, net) {
  const scaledPre = (net.blossom - net.slowStartShift) * BLOSSOM_RATIO * NU7_RATIO;
  const scaledPostBlossom = (net.nu7 - net.blossom) * NU7_RATIO;
  return k * net.postNu7HalvingInterval - scaledPre - scaledPostBlossom + net.nu7;
}

function baseSubsidy(h, net) {
  if (h < net.blossom) return MAX_BLOCK_SUBSIDY;
  if (h < net.nu7) return Math.floor(MAX_BLOCK_SUBSIDY / BLOSSOM_RATIO);
  return Math.floor(Math.floor(MAX_BLOCK_SUBSIDY / BLOSSOM_RATIO) / NU7_RATIO);
}

// ZIP 237 ScheduledBlockSubsidy(height): § 7.8 BlockSubsidy after ZIP 218.
export function scheduledBlockSubsidy(h, net) {
  if (h < net.slowStartInterval) {
    const rate = Math.floor(MAX_BLOCK_SUBSIDY / net.slowStartInterval);
    return h < net.slowStartShift ? rate * h : rate * (h + 1);
  }
  const k = halving(h, net);
  if (k >= 63) return 0;
  return Math.floor(baseSubsidy(h, net) / 2 ** k);
}

// Sum of ScheduledBlockSubsidy(i) for i in [0, h], as BigInt.
// Walks runs of constant subsidy instead of single blocks.
export function cumulativeScheduled(h, net) {
  let total = 0n;
  let i = 0;
  const end = h + 1; // exclusive
  // Slow start: per-block values differ, so sum them directly (20,000 blocks).
  const slowEnd = Math.min(end, net.slowStartInterval);
  for (; i < slowEnd; i++) total += BigInt(scheduledBlockSubsidy(i, net));
  while (i < end) {
    const v = scheduledBlockSubsidy(i, net);
    const runEnd = Math.min(end, nextSubsidyChange(i, net));
    total += BigInt(v) * BigInt(runEnd - i);
    i = runEnd;
  }
  return total;
}

// Smallest height > h at which the scheduled subsidy can change.
function nextSubsidyChange(h, net) {
  const candidates = [];
  if (h < net.blossom) {
    const k = halving(h, net);
    candidates.push(net.slowStartShift + (k + 1) * net.preBlossomHalvingInterval, net.blossom);
  } else if (h < net.nu7) {
    const k = halving(h, net);
    const scaledPre = (net.blossom - net.slowStartShift) * BLOSSOM_RATIO;
    candidates.push((k + 1) * net.postBlossomHalvingInterval - scaledPre + net.blossom, net.nu7);
  } else {
    if (scheduledBlockSubsidy(h, net) === 0) return Infinity;
    candidates.push(postNu7HalvingHeight(halving(h, net) + 1, net));
  }
  return Math.min(...candidates.filter((c) => c > h));
}

// ZIP 237 HalvingInterval(height) and BLOCK_SUBSIDY_FRACTION numerator.
export function fractionNumerator(h, net) {
  const interval = h >= net.nu7 ? net.postNu7HalvingInterval : net.postBlossomHalvingInterval;
  return Math.floor(LN2_SCALED / interval);
}

// ceiling(numerator * balance / 10^10), exact for balance < 2^53.
export function ceilFraction(balance, numerator) {
  const hi = Math.floor(balance / FRACTION_DENOMINATOR);
  const lo = balance - hi * FRACTION_DENOMINATOR;
  const t = numerator * lo; // < 1.4e13 for numerator <= 1375; < 4.2e13 for 4126
  let q = Math.floor(t / FRACTION_DENOMINATOR);
  if (q * FRACTION_DENOMINATOR > t) q -= 1;
  if ((q + 1) * FRACTION_DENOMINATOR <= t) q += 1;
  const ceilLo = q * FRACTION_DENOMINATOR === t ? q : q + 1;
  return numerator * hi + ceilLo;
}

// ZIP 235 NSMFeeContribution: floor(6 * fees / 10), split to stay exact.
export function nsmFeeContribution(fees) {
  return Math.floor(fees / 10) * 6 + Math.floor(((fees % 10) * 6) / 10);
}

// ZIP 237 NSM reissuance height, using the closed form the ZIP gives.
export function nsmReissuanceHeight(net) {
  const A = net.nu7;
  const H3 = postNu7HalvingHeight(3, net);
  const H4 = postNu7HalvingHeight(4, net);
  const h0 = Math.max(A, H3 + 1);
  const b = BigInt(scheduledBlockSubsidy(h0, net));
  const num = BigInt(fractionNumerator(h0, net));
  const D = BigInt(FRACTION_DENOMINATOR);
  const R0 = BigInt(MAX_MONEY) - cumulativeScheduled(h0 - 1, net);
  const Rmax = ((b - 1n) * D) / num;
  const excess = R0 > Rmax ? R0 - Rmax : 0n;
  const h = h0 + Number((excess + b - 1n) / b);
  if (!(h < H4)) throw new Error('reissuance height not before H4');
  return h;
}

// The rounded reference NSM subsidy used to select the reissuance height.
export function referenceSubsidy(h, net) {
  const num = BigInt(fractionNumerator(h, net));
  const R = BigInt(MAX_MONEY) - cumulativeScheduled(h - 1, net);
  const D = BigInt(FRACTION_DENOMINATOR);
  return Number((num * R + D - 1n) / D);
}

// Per-block share of a per-day amount, telescoped so a day sums exactly.
// n is the block index counted from the start of the stream.
export function perDayShare(perDay, n, blocksPerDay = BLOCKS_PER_DAY_NU7) {
  const q = Math.floor(perDay / blocksPerDay);
  const rem = perDay - q * blocksPerDay;
  return q + (Math.floor((rem * (n + 1)) / blocksPerDay) - Math.floor((rem * n) / blocksPerDay));
}

// State at NU7 activation - 1, as ZIP 237 defines it.
export function stateBeforeNu7(net) {
  const scheduled = cumulativeScheduled(net.nu7 - 1, net);
  return {
    height: net.nu7 - 1,
    nsm: net.initialNsmValueBalance,
    issued: Number(scheduled) - net.initialNsmValueBalance,
  };
}

/**
 * Run the NSM forward block by block.
 *
 * opts:
 *   network            'mainnet' | 'testnet' | network object
 *   start              { height, nsm, issued } state after block `height`
 *                      (default: stateBeforeNu7)
 *   endHeight          last height to simulate (inclusive)
 *   removalPerDay      zatoshi removed per day by a generic mechanism (old ZIP graphs)
 *   removalFrom        first height of removalPerDay (default: start.height + 1)
 *   feesPerDay         total transaction fees per day; ZIP 235 sends 60% to the NSM
 *   burnPerDay         ZIP 233 voluntary removal per day (NU8 onward)
 *   events             [{ height, amount }] one-off removals (e.g. ZIP 1018)
 *   sampleEvery        record every N blocks (also records halving boundaries)
 *   reissuanceHeight   override NSM_REISSUANCE_HEIGHT (default: from the ZIP)
 *
 * Returns { samples, periods, reissuanceHeight, final }.
 */
export function simulate(opts) {
  const net = getNetwork(opts.network ?? 'mainnet');
  const start = opts.start ?? stateBeforeNu7(net);
  const endHeight = opts.endHeight;
  const R = opts.reissuanceHeight ?? nsmReissuanceHeight(net);
  const removalPerDay = opts.removalPerDay ?? 0;
  const removalFrom = opts.removalFrom ?? start.height + 1;
  const feesPerDay = opts.feesPerDay ?? 0;
  const burnPerDay = opts.burnPerDay ?? 0;
  const burnFrom = Math.max(opts.burnFrom ?? net.nu8, start.height + 1);
  const sampleEvery = opts.sampleEvery ?? 3456;
  const events = new Map();
  for (const e of opts.events ?? []) {
    if (!Number.isInteger(e.height) || !Number.isInteger(e.amount) || e.amount < 0) throw new Error(`invalid removal event ${JSON.stringify(e)}`);
    events.set(e.height, (events.get(e.height) ?? 0) + e.amount);
  }

  if (start.height + 1 < net.nu7) throw new Error('start must be at or after NU7 activation - 1');

  let nsm = start.nsm;
  let issued = start.issued;
  let cumAdditional = 0;
  let cumRemoved = 0;
  let cumScheduled = 0;

  const samples = { height: [], scheduled: [], additional: [], issued: [], nsm: [], removed: [] };
  const record = (h, sched, add) => {
    samples.height.push(h);
    samples.scheduled.push(sched);
    samples.additional.push(add);
    samples.issued.push(issued);
    samples.nsm.push(nsm);
    samples.removed.push(cumRemoved);
  };

  // Per-halving-period summary, in the style of the zsf-simulator output.
  const periods = [];
  let period = null;
  const openPeriod = (k, h) => ({ halving: k, startHeight: h, nsmSubsidies: 0, legacySubsidies: 0, removed: 0, minBlock: Infinity, maxBlock: 0 });

  let lastHalving = -1;
  let atReissuance = null; // NSMValueBalance(R-1) and the first AdditionalBlockSubsidy
  for (let h = start.height + 1; h <= endHeight; h++) {
    const sched = scheduledBlockSubsidy(h, net);
    const add = h >= R ? ceilFraction(nsm, fractionNumerator(h, net)) : 0;

    let removed = 0;
    if (removalPerDay && h >= removalFrom) removed += perDayShare(removalPerDay, h - removalFrom);
    if (feesPerDay) removed += nsmFeeContribution(perDayShare(feesPerDay, h - start.height - 1));
    if (burnPerDay && h >= burnFrom) removed += perDayShare(burnPerDay, h - burnFrom);
    const ev = events.get(h);
    if (ev) removed += ev;
    if (removed > issued + sched + add) throw new Error(`removal at ${h} exceeds issued supply`);
    if (h === R) atReissuance = { height: R, nsmBefore: nsm, additional: add, scheduled: sched };

    // ZIP 237 § 4.17: NSMValueBalance(h) = NSMValueBalance(h-1) - Additional(h) + Removed(h)
    nsm = nsm - add + removed;
    issued = issued + sched + add - removed;
    if (nsm < 0) throw new Error(`NSM value balance negative at ${h}`);
    cumAdditional += add;
    cumRemoved += removed;
    cumScheduled += sched;

    const k = halving(h, net);
    if (k !== lastHalving) {
      if (period) periods.push(period);
      period = openPeriod(k, h);
      lastHalving = k;
      record(h, sched, add);
    }
    const block = sched + add;
    period.nsmSubsidies += block;
    period.legacySubsidies += sched;
    period.removed += removed;
    if (block < period.minBlock) period.minBlock = block;
    if (block > period.maxBlock) period.maxBlock = block;

    if ((h - start.height) % sampleEvery === 0 || h === endHeight || h === R || ev) record(h, sched, add);
  }
  if (period) periods.push(period);

  return {
    network: net.name,
    reissuanceHeight: R,
    atReissuance,
    samples,
    periods,
    final: { height: endHeight, nsm, issued, cumAdditional, cumRemoved, cumScheduled },
  };
}

// Same results as simulate(), restructured for speed: per-day shares are
// periodic in 3456 blocks, so they are precomputed; the subsidy and the
// fraction only change at halvings; the ceiling is inlined.
function pushSample(s, h, sched, add, issued, nsm, removed) {
  s.height.push(h);
  s.scheduled.push(sched);
  s.additional.push(add);
  s.issued.push(issued);
  s.nsm.push(nsm);
  s.removed.push(removed);
}

function makePeriod(halving, startHeight, nsmSubsidies, legacySubsidies, removed, minBlock, maxBlock) {
  return { halving, startHeight, nsmSubsidies, legacySubsidies, removed, minBlock, maxBlock };
}

export function simulateFast(opts) {
  const net = getNetwork(opts.network ?? 'mainnet');
  const start = opts.start ?? stateBeforeNu7(net);
  const endHeight = opts.endHeight;
  const R = opts.reissuanceHeight ?? nsmReissuanceHeight(net);
  const removalPerDay = opts.removalPerDay ?? 0;
  const removalFrom = opts.removalFrom ?? start.height + 1;
  const feesPerDay = opts.feesPerDay ?? 0;
  const burnPerDay = opts.burnPerDay ?? 0;
  const burnFrom = Math.max(opts.burnFrom ?? net.nu8, start.height + 1);
  const sampleEvery = opts.sampleEvery ?? 3456;
  const D = FRACTION_DENOMINATOR;
  const P = BLOCKS_PER_DAY_NU7;
  if (start.height + 1 < net.nu7) throw new Error('start must be at or after NU7 activation - 1');

  const pattern = (perDay, f = (x) => x) => {
    const a = new Float64Array(P);
    for (let i = 0; i < P; i++) a[i] = f(perDayShare(perDay, i));
    return a;
  };
  const remPat = removalPerDay ? pattern(removalPerDay) : null;
  const feePat = feesPerDay ? pattern(feesPerDay, nsmFeeContribution) : null;
  const burnPat = burnPerDay ? pattern(burnPerDay) : null;
  for (const e of opts.events ?? []) {
    if (!Number.isInteger(e.height) || !Number.isInteger(e.amount) || e.amount < 0) throw new Error(`invalid removal event ${JSON.stringify(e)}`);
  }
  const evs = [...(opts.events ?? [])]
    .filter((e) => e.height > start.height && e.height <= endHeight)
    .sort((a, b) => a.height - b.height);
  const evMerged = [];
  for (const e of evs) {
    const last = evMerged[evMerged.length - 1];
    if (last && last.height === e.height) last.amount += e.amount;
    else evMerged.push({ height: e.height, amount: e.amount });
  }
  let evIdx = 0;

  let nsm = start.nsm;
  let issued = start.issued;
  let cumAdditional = 0;
  let cumRemoved = 0;
  let cumScheduled = 0;
  const samples = { height: [], scheduled: [], additional: [], issued: [], nsm: [], removed: [] };
  const periods = [];
  // Hot state stays in plain locals that no closure captures, so V8 keeps the
  // doubles in registers instead of boxing them in a context object.
  let pHalving = -1, pStart = 0, pNsm = 0, pLegacy = 0, pRemoved = 0, pMin = Infinity, pMax = 0;

  let h = start.height + 1;
  let remI = removalPerDay && h >= removalFrom ? (h - removalFrom) % P : 0;
  let feeI = 0;
  let burnI = burnPerDay && h >= burnFrom ? (h - burnFrom) % P : 0;
  let sampleI = 1 % sampleEvery;
  let k = -1;
  let sched = 0;
  let num = 0;
  let ratio = 0;
  let boundary = h;
  let atReissuance = null;

  for (; h <= endHeight; h++) {
    const newPeriod = h === boundary;
    if (newPeriod) {
      k = halving(h, net);
      sched = scheduledBlockSubsidy(h, net);
      num = fractionNumerator(h, net);
      ratio = num / D;
      boundary = postNu7HalvingHeight(k + 1, net);
    }
    let add = 0;
    if (h >= R) {
      // Fast path: y = nsm * num / D in floating point is within ~1e-7 of the
      // true value (y < 3e8), so its ceiling is exact unless y is within 1e-6
      // of an integer; only then take the exact integer path.
      const y = nsm * ratio;
      const fr = y - Math.floor(y);
      if (fr > 1e-6 && fr < 1 - 1e-6) {
        add = Math.ceil(y);
      } else {
        // hi < 2^31 and t < 1.4e13, so truncating float division is an exact floor.
        const hi = (nsm / D) | 0;
        const t = num * (nsm - hi * D);
        const q = (t / D) | 0;
        add = num * hi + q + (t - q * D > 0 ? 1 : 0);
      }
    }
    let removed = 0;
    if (remPat && h >= removalFrom) { removed += remPat[remI]; if (++remI === P) remI = 0; }
    if (feePat) { removed += feePat[feeI]; if (++feeI === P) feeI = 0; }
    if (burnPat && h >= burnFrom) { removed += burnPat[burnI]; if (++burnI === P) burnI = 0; }
    let ev = 0;
    if (evIdx < evMerged.length && evMerged[evIdx].height === h) { ev = evMerged[evIdx].amount; removed += ev; evIdx++; }
    if (removed > issued + sched + add) throw new Error(`removal at ${h} exceeds issued supply`);
    if (h === R) atReissuance = { height: R, nsmBefore: nsm, additional: add, scheduled: sched };

    nsm = nsm - add + removed;
    issued = issued + sched + add - removed;
    cumAdditional += add;
    cumRemoved += removed;
    cumScheduled += sched;

    if (newPeriod) {
      if (pHalving >= 0) periods.push(makePeriod(pHalving, pStart, pNsm, pLegacy, pRemoved, pMin, pMax));
      pHalving = k; pStart = h; pNsm = 0; pLegacy = 0; pRemoved = 0; pMin = Infinity; pMax = 0;
      pushSample(samples, h, sched, add, issued, nsm, cumRemoved);
    }
    const block = sched + add;
    pNsm += block;
    pLegacy += sched;
    pRemoved += removed;
    if (block < pMin) pMin = block;
    if (block > pMax) pMax = block;

    const atSample = sampleI === 0;
    if (++sampleI === sampleEvery) sampleI = 0;
    if (atSample || h === endHeight || h === R || ev) pushSample(samples, h, sched, add, issued, nsm, cumRemoved);
  }
  if (pHalving >= 0) periods.push(makePeriod(pHalving, pStart, pNsm, pLegacy, pRemoved, pMin, pMax));
  if (nsm < 0) throw new Error('NSM value balance negative');

  return {
    network: net.name,
    reissuanceHeight: R,
    atReissuance,
    samples,
    periods,
    final: { height: endHeight, nsm, issued, cumAdditional, cumRemoved, cumScheduled },
  };
}

// ---- Time axis -----------------------------------------------------------
// Inverse of heightToTime: the height expected at a Unix time (ms), interpolating
// between anchors and assuming 25 s blocks after the last one.
export function timeToHeight(t, anchors) {
  if (!anchors?.length) throw new Error('no time anchors');
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1], b = anchors[i];
    if (t <= b.time) return a.height + Math.round(((t - a.time) * (b.height - a.height)) / (b.time - a.time));
  }
  const last = anchors[anchors.length - 1];
  return last.height + Math.round((t - last.time) / (NU7_SPACING_SECONDS * 1000));
}


// Observed block times (UTC ms) used to place history; the future uses the
// 25 s target spacing from the last anchor.
export const TIME_ANCHORS = {
  mainnet: [
    { height: 0, time: 1_477_641_360_000 }, // genesis, 2016-10-28 07:56:00 UTC
    { height: 653_600, time: 1_576_101_005_000 }, // Blossom activation block
    { height: 2_726_400, time: 1_732_359_779_000 }, // second halving block, 2024-11-23 11:02:59 UTC
    { height: 3_543_405, time: 1_793_932_442_000 }, // NU7 activation block
    { height: 3_685_000, time: 1_797_478_390_000 }, // NU8 activation block
    { height: 3_695_000, time: 1_797_727_539_000 }, // observed 2026-12-20
  ],
  testnet: [],
};

export function heightToTime(h, anchors) {
  if (!anchors.length) return null;
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (h <= b.height) return a.time + ((b.time - a.time) * (h - a.height)) / (b.height - a.height);
  }
  const last = anchors[anchors.length - 1];
  return last.time + (h - last.height) * NU7_SPACING_SECONDS * 1000;
}

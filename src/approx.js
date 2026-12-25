// Fast day-by-day approximation of the ZIP 237 NSM, used only for an instant
// preview while the exact block-by-block engine runs in a worker.
// Within a step of n blocks with constant scheduled subsidy and constant
// per-block removal r, N_{i+1} = N_i (1 - f) + r has the closed form
// N_n = N_0 a^n + r (1 - a^n) / f, with a = 1 - f. The exact engine rounds up
// each block, which this ignores (at most n zatoshi per step).
import {
  getNetwork, stateBeforeNu7, nsmReissuanceHeight, scheduledBlockSubsidy,
  fractionNumerator, halving, postNu7HalvingHeight, BLOCKS_PER_DAY_NU7, FRACTION_DENOMINATOR,
} from './zip237.js';

export function simulateApprox(opts) {
  const net = getNetwork(opts.network ?? 'mainnet');
  const start = opts.start ?? stateBeforeNu7(net);
  const endHeight = opts.endHeight;
  const R = opts.reissuanceHeight ?? nsmReissuanceHeight(net);
  const P = BLOCKS_PER_DAY_NU7;
  const removalFrom = opts.removalFrom ?? start.height + 1;
  const burnFrom = Math.max(opts.burnFrom ?? net.nu8, start.height + 1);
  const perBlock = (h) =>
    ((opts.removalPerDay ?? 0) * (h >= removalFrom ? 1 : 0) +
      0.6 * (opts.feesPerDay ?? 0) +
      (opts.burnPerDay ?? 0) * (h >= burnFrom ? 1 : 0)) / P;
  const events = [...(opts.events ?? [])].filter((e) => e.height > start.height && e.height <= endHeight).sort((a, b) => a.height - b.height);

  let nsm = start.nsm;
  let issued = start.issued;
  let cumRemoved = 0;
  const samples = { height: [], scheduled: [], additional: [], issued: [], nsm: [], removed: [] };
  const push = (h, sched, add) => {
    samples.height.push(h); samples.scheduled.push(sched); samples.additional.push(add);
    samples.issued.push(issued); samples.nsm.push(nsm); samples.removed.push(cumRemoved);
  };

  let h = start.height + 1;
  let ei = 0;
  let atReissuance = null;
  while (h <= endHeight) {
    const sched = scheduledBlockSubsidy(h, net);
    const f = h >= R ? fractionNumerator(h, net) / FRACTION_DENOMINATOR : 0;
    // AdditionalBlockSubsidy(h) depends on NSMValueBalance(h-1), before block h's removals.
    const addHere = f ? Math.ceil(f * nsm) : 0;
    if (h === R) atReissuance = { height: R, nsmBefore: nsm, additional: addHere, scheduled: sched };
    while (ei < events.length && events[ei].height <= h) {
      nsm += events[ei].amount; issued -= events[ei].amount; cumRemoved += events[ei].amount; ei++;
    }
    // Step to the next day, halving, reissuance start, stream start or event.
    let next = Math.min(h + P, endHeight + 1, postNu7HalvingHeight(halving(h, net) + 1, net));
    for (const b of [R, removalFrom, burnFrom]) if (b > h && b < next) next = b;
    if (ei < events.length && events[ei].height < next) next = events[ei].height;
    const n = next - h;
    const r = perBlock(h);
    push(h, sched, addHere);
    let n1;
    if (f) {
      const an = Math.pow(1 - f, n);
      n1 = nsm * an + (r * (1 - an)) / f;
    } else {
      n1 = nsm + r * n;
    }
    const reissued = nsm + r * n - n1;
    nsm = n1;
    issued += sched * n + reissued - r * n;
    cumRemoved += r * n;
    h = next;
  }
  push(endHeight, scheduledBlockSubsidy(endHeight, net), endHeight >= R ? Math.ceil((fractionNumerator(endHeight, net) / FRACTION_DENOMINATOR) * nsm) : 0);
  return { network: net.name, reissuanceHeight: R, atReissuance, samples, periods: null, approximate: true };
}

import {
  COIN, NETWORKS, TIME_ANCHORS, NU7_SPACING_SECONDS, BLOCKS_PER_DAY_NU7,
  nsmReissuanceHeight, stateBeforeNu7, heightToTime, timeToHeight, fractionNumerator, FRACTION_DENOMINATOR, cumulativeScheduled,
} from '../src/zip237.js';
import { simulateApprox } from '../src/approx.js';
import { lineChart } from '../src/svg.js';
import { LineChart, XDomain } from './chart.js';

const net = NETWORKS.mainnet;
const R = nsmReissuanceHeight(net);
// ZIP 1018 deadline: 30 days (wall clock) after Mainnet reached NU8; the block expected then.
const NU8_TIME = TIME_ANCHORS.mainnet.find((a) => a.height === net.nu8).time;
const ZIP1018_DEFAULT_HEIGHT = timeToHeight(NU8_TIME + 30 * 86400e3, TIME_ANCHORS.mainnet);
// Sum of all fees in blocks 3,543,405 to 3,684,999, per day. Used when the last 7 days cannot be loaded.
const FEES_AVERAGE = 1.95;
const FEES_HINT = `Fees on chain averaged ${FEES_AVERAGE} ZEC a day from NU7 to NU8`;
const COLORS = { schedule: '#9a938d', zip237: '#eab309' }; // the page's gray and amber

// ---------- state ----------
const DEFAULTS = {
  removal: 100, fees: 0, burn: 0, zip1018: false, zip1018Height: ZIP1018_DEFAULT_HEIGHT,
  events: [], end: 2080, start: 'spec',
};
const END_YEARS = [2035, 2040, 2050, 2060, 2080, 2100, 2140];
const nonNeg = (v, d) => (Number.isFinite(v) && v >= 0 ? v : d);
function sanitize(st) {
  st.removal = nonNeg(st.removal, DEFAULTS.removal);
  st.fees = nonNeg(st.fees, DEFAULTS.fees);
  st.burn = nonNeg(st.burn, DEFAULTS.burn);
  if (!END_YEARS.includes(st.end)) st.end = DEFAULTS.end;
  if (!Number.isInteger(st.zip1018Height) || st.zip1018Height < net.nu8) st.zip1018Height = ZIP1018_DEFAULT_HEIGHT;
  st.events = (st.events ?? []).filter((e) => Number.isInteger(e.height) && e.height >= net.nu8 && Number.isFinite(e.zec) && e.zec > 0);
  return st;
}
function readHash() {
  try {
    const p = new URLSearchParams(location.hash.slice(1));
    const o = {};
    for (const k of ['removal', 'fees', 'burn', 'end', 'zip1018Height']) if (p.has(k)) o[k] = Number(p.get(k));
    if (p.has('zip1018')) o.zip1018 = p.get('zip1018') === '1';
    if (p.has('start')) o.start = p.get('start') === 'live' ? 'live' : 'spec';
    if (p.has('ev')) o.events = p.get('ev').split(';').filter(Boolean).map((s) => { const [h, a] = s.split(':'); return { height: Number(h), zec: Number(a) }; });
    return o;
  } catch { return {}; }
}
function writeHash() {
  const p = new URLSearchParams();
  for (const k of ['removal', 'fees', 'burn', 'end']) if (state[k] !== DEFAULTS[k]) p.set(k, state[k]);
  if (state.zip1018) { p.set('zip1018', '1'); if (state.zip1018Height !== ZIP1018_DEFAULT_HEIGHT) p.set('zip1018Height', state.zip1018Height); }
  if (state.start === 'live') p.set('start', 'live');
  if (state.events.length) p.set('ev', state.events.map((e) => `${e.height}:${e.zec}`).join(';'));
  history.replaceState(null, '', p.toString() ? `#${p}` : location.pathname);
}

let state = sanitize({ ...DEFAULTS, ...readHash() });
let live = null; // { height, time, nsm, issued }

// ---------- time helpers ----------
function anchors() {
  const a = [...TIME_ANCHORS.mainnet];
  if (live && live.height > a[a.length - 1].height) a.push({ height: live.height, time: live.time });
  return a;
}
const yearOf = (h) => 1970 + heightToTime(h, anchors()) / (365.2425 * 86400e3);
const dateOf = (h) => {
  const t = heightToTime(h, anchors());
  return Number.isFinite(t) && Math.abs(t) < 8.64e15 ? new Date(t).toISOString().slice(0, 10) : '—';
};
const longDate = (h) => new Date(heightToTime(h, anchors())).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
// First block expected at or after 1 January of the year, UTC.
const heightForYear = (y) => {
  const t = Date.UTC(y, 0, 1);
  const a = anchors();
  let h = timeToHeight(t, a);
  if (heightToTime(h, a) < t) h++;
  return h;
};
const heightForDate = (iso) => timeToHeight(Date.parse(iso + 'T00:00:00Z'), anchors());

// ---------- formatting ----------
const zec = (z, d = 2) => (z / COIN).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const int = (n) => Math.round(n).toLocaleString('en-US');
// Whole ZEC for large amounts, two decimals below 1,000 ZEC so small balances do not round to 0.
const zecS = (z) => zec(z, Math.abs(z) < 1000 * COIN ? 2 : 0);

// ---------- simulation options ----------
// The one-off removals that apply to the current start, with their labels.
function activeEvents(startHeight) {
  const list = state.events.map((e) => ({ height: Math.floor(e.height), zec: e.zec, label: `${int(e.zec)} ZEC` }))
    .filter((e) => e.height >= net.nu8 && e.zec > 0);
  if (state.zip1018 && !zip1018Skipped()) list.push({ height: state.zip1018Height, zec: 50_000, label: 'ZIP 1018' });
  return list.filter((e) => e.height > startHeight && e.height <= heightForYear(state.end));
}
// With a live start, the ZCG removal may already be in the chain balance.
function zip1018Skipped() {
  if (state.start !== 'live' || !live) return null;
  if (live.height >= state.zip1018Height) return 'the chosen height is already in the past';
  if (live.nsm >= 50_000 * COIN) return 'the live NSM balance already holds over 50,000 ZEC, so the removal has probably happened';
  return null;
}
function startHeight() {
  return state.start === 'live' && live ? live.height : net.nu7 - 1;
}

function simOptions() {
  const events = activeEvents(startHeight()).map((e) => ({ height: e.height, amount: Math.round(e.zec * COIN) }));
  const start = state.start === 'live' && live ? { height: live.height, nsm: live.nsm, issued: live.issued } : stateBeforeNu7(net);
  const endHeight = heightForYear(state.end);
  const span = endHeight - start.height;
  return {
    network: 'mainnet',
    start,
    endHeight,
    removalPerDay: Math.round(state.removal * COIN),
    removalFrom: Math.max(net.nu7, start.height + 1),
    feesPerDay: Math.round(state.fees * COIN),
    burnPerDay: Math.round(state.burn * COIN),
    events,
    sampleEvery: Math.max(BLOCKS_PER_DAY_NU7, Math.ceil(span / 2500)),
  };
}

// ---------- charts ----------
const domain = new XDomain();
const tipHead = (i) => `<div class="tip-h">${dateOf(current.samples.height[i])} · block ${int(current.samples.height[i])}</div>`;
const subsidyChart = new LineChart({
  container: document.getElementById('chart-subsidy'),
  yLabel: 'Block subsidy per block (ZEC)',
  yFormat: (v, s) => v.toFixed(s < 0.01 ? 3 : 2),
  domain,
  tooltipRows: (i, series) => tipHead(i) + series.map((s) => `<div><span class="sw" style="background:${s.color}"></span>${s.name}: <b>${s.y[i].toFixed(8)}</b> ZEC</div>`).join('')
    + `<div class="muted">extra from NSM: ${(current.samples.additional[i] / COIN).toFixed(8)} ZEC</div>`,
});
const balanceChart = new LineChart({
  container: document.getElementById('chart-balance'),
  yLabel: 'NSM Value Balance (ZEC)',
  yFormat: (v) => v.toLocaleString('en-US'),
  domain,
  tooltipRows: (i, series) => tipHead(i) + series.map((s) => `<div><span class="sw" style="background:${s.color}"></span>${s.name}: <b>${int(s.y[i])}</b> ZEC</div>`).join('')
    + `<div class="muted">removed since ${state.start === 'live' && live ? `block ${int(live.height)}` : 'NU7'}: ${int(current.samples.removed[i] / COIN)} ZEC</div>`,
});

let current = null;
function render(result, exact) {
  current = result;
  const s = result.samples;
  const x = s.height.map(yearOf);
  domain.setFull(x[0], x[x.length - 1]);
  const markers = [{ x: yearOf(R), label: 'reissuance starts' }];
  for (const e of activeEvents(startHeight())) markers.push({ x: yearOf(e.height), label: e.label });
  subsidyChart.markers = markers;
  balanceChart.markers = markers;
  subsidyChart.setData(x, [
    { name: 'Halving schedule only', color: COLORS.schedule, y: s.scheduled.map((v) => v / COIN), step: true },
    { name: 'With ZIP 237', color: COLORS.zip237, y: s.scheduled.map((v, i) => (v + s.additional[i]) / COIN), step: true, dash: '6 4' },
  ]);
  balanceChart.setData(x, [{ name: 'NSM Value Balance', color: COLORS.zip237, y: s.nsm.map((v) => v / COIN) }]);
  renderStats(result);
  renderPeriods(result);
  const badge = document.getElementById('exact-badge');
  badge.textContent = exact ? `exact, block by block (${int(result.final.height - result.samples.height[0] + 1)} blocks)` : 'preview, refining…';
  badge.className = exact ? 'badge ok' : 'badge busy';
}

// One sentence that reads the current result in plain words.
function renderSummary(result) {
  // The preview has the same sentence as the exact result, so the page below does not move.
  const reissued = result.final ? result.final.cumAdditional : result.previewReissued;
  document.getElementById('summary').innerHTML = `${assumptionText()} By 1 January ${state.end}, miners have received <b>${zecS(reissued)} ZEC</b> on top of the halving schedule.`;
}

function renderStats(result) {
  renderSummary(result);
  const s = result.samples;
  const atR = result.atReissuance;
  const nsmAtR = atR ? atR.nsmBefore : null;
  const addAtR = atR ? atR.additional : null;
  const isLive = state.start === 'live' && live;
  const perDay = (state.removal + 0.6 * state.fees + state.burn) * COIN;
  const f = fractionNumerator(R, net) / FRACTION_DENOMINATOR;
  const steady = perDay ? perDay / BLOCKS_PER_DAY_NU7 / f : 0;
  const last = s.height.length - 1;
  const fin = result.final ?? { cumAdditional: null, nsm: s.nsm[last] };
  const cards = [
    ['Reissuance starts', `block ${int(R)}`, `≈ ${dateOf(R)}`],
    ['NSM balance just before it', nsmAtR !== null ? `${zecS(nsmAtR)} ZEC` : '—',
      isLive ? "today's balance plus everything removed from now until then" : 'the 368.58 ZEC seed plus everything removed since NU7'],
    ['Extra subsidy at that block', addAtR !== null ? `${(addAtR / COIN).toFixed(8)} ZEC` : '—', atR ? `on top of ${(atR.scheduled / COIN).toFixed(8)} ZEC scheduled` : 'after the chosen end year'],
    ['Long-run balance', perDay ? `≈ ${int(steady / COIN)} ZEC` : '—', perDay ? 'where reissuance equals the daily removal' : 'no ongoing removal'],
    [`NSM balance on 1 Jan ${state.end}`, `${zecS(fin.nsm)} ZEC`, 'still waiting to be reissued'],
  ];
  document.getElementById('stats').innerHTML = cards.map(([k, v, sub]) => `<div class="card"><div class="k">${k}</div><div class="v">${v}</div><div class="sub">${sub}</div></div>`).join('');
}

// While there is an error there are no rows or cards to show; hold the space they had.
function holdHeight(on) {
  for (const el of [document.querySelector('.table-wrap'), document.getElementById('stats')]) {
    if (!on) el.style.minHeight = '';
    else if (!el.style.minHeight) el.style.minHeight = `${el.offsetHeight}px`;
  }
}

function renderPeriods(result) {
  const tb = document.getElementById('periods');
  // Until the exact result arrives, keep the previous rows, dimmed, so the page keeps its height.
  tb.classList.toggle('stale', !result.periods);
  if (!result.periods) {
    if (!tb.children.length) tb.innerHTML = '<tr><td colspan="6" class="muted">computing…</td></tr>';
    return;
  }
  holdHeight(false);
  const periods = result.periods.filter((p) => p.legacySubsidies > 0 || p.nsmSubsidies > 0);
  const lastP = periods[periods.length - 1];
  tb.innerHTML = periods.map((p) => {
    const diff = p.nsmSubsidies - p.legacySubsidies;
    const partial = p === periods[0] ? '<div class="muted" title="Counted from the simulation start, not the whole period">partial, from the start</div>'
      : p === lastP ? `<div class="muted" title="Counted up to the chosen end year, not the whole period">partial, until ${state.end}</div>` : '';
    return `<tr><td>${p.halving}</td><td>${int(p.startHeight)}<div class="muted">${dateOf(p.startHeight)}</div>${partial}</td>
      <td>${zec(p.legacySubsidies, 0)}</td><td>${zec(p.nsmSubsidies, 0)}</td><td>${diff ? '+' : ''}${zec(diff, 0)}</td><td>${zec(p.removed, 0)}</td></tr>`;
  }).join('');
}

// ---------- run ----------
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let runId = 0;
let lastExact = null;
worker.onmessage = (e) => {
  if (e.data.id !== runId) return;
  if (e.data.error) { showError(e.data.error); return; }
  lastExact = e.data.result;
  render(e.data.result, true);
};
function showError(msg) {
  const b = document.getElementById('exact-badge');
  b.textContent = msg; b.className = 'badge err';
  holdHeight(true);
  document.getElementById('periods').classList.remove('stale');
  document.getElementById('stats').innerHTML = `<div class="card" style="grid-column: 1 / -1"><div class="k">No result</div><div class="v">—</div><div class="sub">${msg}. Lower the removal rates or amounts.</div></div>`;
  document.getElementById('summary').textContent = 'These assumptions remove more ZEC than exists.';
  document.getElementById('periods').innerHTML = '<tr><td colspan="6" class="muted">no result</td></tr>';
  subsidyChart.setData([], []);
  balanceChart.setData([], []);
  current = null;
  lastExact = null;
}

// The preset buttons stay highlighted while the assumptions still match the preset.
let presetName = null;
let presetSnapshot = null;
const scenarioKey = () => JSON.stringify({ ...state, end: undefined });
function markPreset() {
  const active = presetSnapshot === scenarioKey() ? presetName : null;
  for (const b of document.querySelectorAll('[data-preset]')) b.classList.toggle('active', b.dataset.preset === active);
}

let timer = null;
function run() {
  writeHash();
  syncHints();
  markPreset();
  const opts = simOptions();
  try {
    const preview = simulateApprox(opts);
    // what was there at the start, plus everything removed, minus what is left
    preview.previewReissued = opts.start.nsm + preview.samples.removed.at(-1) - preview.samples.nsm.at(-1);
    render(preview, false);
  } catch (err) { clearTimeout(timer); runId++; showError(err.message); return; }
  clearTimeout(timer);
  const id = ++runId;
  lastExact = null;
  timer = setTimeout(() => worker.postMessage({ id, opts }), 120);
}

// ---------- controls ----------
const $ = (id) => document.getElementById(id);
function syncHints() {
  const skip = state.zip1018 ? zip1018Skipped() : null;
  $('zip1018-date').textContent = skip ? `Not added: ${skip}.` : `50,000 ZEC, ${longDate(state.zip1018Height)}`;
}
function syncControls() {
  syncHints();
  $('fees-hint').textContent = live?.feesPerDay != null
    ? `${FEES_HINT}, and ${live.feesPerDay.toFixed(2)} over the last 7 days.`
    : `${FEES_HINT}.`;
  $('removal').value = state.removal;
  $('fees').value = state.fees;
  $('burn').value = state.burn;
  $('zip1018').checked = state.zip1018;
  $('zip1018-height').value = state.zip1018Height;
  $('end').value = state.end;
  for (const r of document.querySelectorAll('input[name=start]')) r.checked = r.value === state.start;
  renderEvents();
}
function bindNumber(id, key) {
  $(id).addEventListener('input', () => {
    const v = Number($(id).value);
    if (Number.isFinite(v) && v >= 0) { state[key] = v; run(); }
  });
}
bindNumber('removal', 'removal');
bindNumber('fees', 'fees');
bindNumber('burn', 'burn');
$('zip1018').addEventListener('change', () => { state.zip1018 = $('zip1018').checked; run(); });
$('zip1018-height').addEventListener('input', () => {
  const v = Number($('zip1018-height').value);
  if (Number.isInteger(v) && v >= net.nu8) { state.zip1018Height = v; run(); }
});
$('end').addEventListener('change', () => { state.end = Number($('end').value); renderEvents(); run(); });
for (const r of document.querySelectorAll('input[name=start]')) {
  r.addEventListener('change', async () => {
    if (r.value === 'live' && !(await freshLive())) { syncControls(); return; }
    state.start = r.value;
    syncControls();
    run();
  });
}

function renderEvents() {
  const box = $('events');
  box.innerHTML = '';
  state.events.forEach((e, idx) => {
    const row = document.createElement('div');
    row.className = 'event';
    row.innerHTML = `<div class="line"><label for="ev-zec-${idx}">Amount in ZEC</label><input id="ev-zec-${idx}" class="wide" type="number" min="0" step="any" value="${e.zec}" data-k="zec"></div>
      <div class="line"><label for="ev-height-${idx}">At block</label><input id="ev-height-${idx}" class="wide" type="number" min="${net.nu8}" step="1" value="${e.height}" data-k="height"></div>
      <div class="line"><span class="muted" data-k="date">≈ ${dateOf(e.height)}</span><button type="button" class="plain" aria-label="Delete this removal">Delete</button></div>
      <span class="muted" data-k="note"></span>`;
    const note = () => {
      const h = Math.floor(e.height);
      row.querySelector('[data-k=note]').textContent = h <= startHeight() ? 'not applied: before the simulation start'
        : h > heightForYear(state.end) ? 'not applied: after the chosen end year' : '';
    };
    note();
    row.querySelectorAll('input').forEach((inp) => inp.addEventListener('input', () => {
      const v = Number(inp.value);
      if (!Number.isFinite(v) || v < 0) return;
      if (inp.dataset.k === 'height' && (!Number.isInteger(v) || v < net.nu8)) return;
      e[inp.dataset.k] = v;
      row.querySelector('[data-k=date]').textContent = `≈ ${dateOf(e.height)}`;
      note();
      run();
    }));
    row.querySelector('button').addEventListener('click', () => { state.events.splice(idx, 1); renderEvents(); run(); });
    box.appendChild(row);
  });
}
$('add-event').addEventListener('click', () => {
  state.events.push({ zec: 10_000, height: heightForDate(`${new Date().getUTCFullYear() + 2}-01-01`) });
  renderEvents();
  run();
});

const PRESETS = {
  zip: { ...DEFAULTS },
  none: { ...DEFAULTS, removal: 0 },
  today: { ...DEFAULTS, removal: 0, fees: FEES_AVERAGE, burn: 0, zip1018: true, start: 'live' },
};
for (const b of document.querySelectorAll('[data-preset]')) {
  b.addEventListener('click', async () => {
    const p = PRESETS[b.dataset.preset];
    if (p.start === 'live' && !(await freshLive())) return;
    state = { ...p, events: [] };
    if (b.dataset.preset === 'today' && live?.feesPerDay != null) state.fees = Math.round(live.feesPerDay * 100) / 100;
    presetName = b.dataset.preset;
    presetSnapshot = scenarioKey();
    syncControls();
    domain.reset();
    run();
  });
}

// ---------- live chain ----------
// Blockchair can report a new tip before it can serve that block; it then answers with empty data.
// Step back one block at a time instead of failing.
const TIP_LOOKBACK = 5;
// A source that stays silent counts as failed, so the backup gets its turn.
const FETCH_TIMEOUT = 6000;
const getJson = async (url) => (await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT) })).json();
async function fetchRecentBlock(tip) {
  for (let h = tip; h > tip - TIP_LOOKBACK; h--) {
    const raw = await getJson(`https://api.blockchair.com/zcash/raw/block/${h}`);
    const block = raw.data?.[String(h)]?.decoded_raw_block;
    if (block) return { h, block };
  }
  throw new Error(`no data for blocks ${tip - TIP_LOOKBACK + 1} to ${tip}`);
}

async function fetchFromBlockchair() {
  const stats = await getJson('https://api.blockchair.com/zcash/stats');
  return fetchRecentBlock(stats.data.best_block_height);
}

// ZecBlock returns the balances at its tip, but not the block time, so that takes a second request.
async function fetchFromZecBlock() {
  const api = 'https://api.zecblock.com/v1';
  const { data: info } = await getJson(`${api}/network/blockchain-info`);
  const { data: header } = await getJson(`${api}/blocks/${info.blocks}`);
  const time = Number(header.timestamp);
  if (!Number.isSafeInteger(time)) throw new Error(`no time for block ${info.blocks}`);
  return { h: info.blocks, block: { time, nsmValueBalance: info.nsmValueBalance, chainSupply: info.chainSupply } };
}

async function fetchTip() {
  try {
    return await fetchFromBlockchair();
  } catch (err) {
    console.warn('Blockchair:', err);
    return { ...await fetchFromZecBlock(), blockchairSilent: err.name === 'TimeoutError' };
  }
}

// Fetch again when the data on the page is more than two minutes old; keep the old data if that fails.
const LIVE_MAX_AGE = 120_000;
async function freshLive() {
  if (live && Date.now() - live.fetchedAt < LIVE_MAX_AGE) return true;
  if (await fetchLive()) return true;
  if (live) showLive();
  return Boolean(live);
}
const showLive = () => { $('live-status').textContent = `${zec(live.nsm)} ZEC at block ${int(live.height)}`; };

async function fetchLive() {
  const st = $('live-status');
  st.textContent = 'Getting the latest block…';
  try {
    const { h, block: b, blockchairSilent } = await fetchTip();
    const nsm = b.nsmValueBalance.chainValueZat;
    const issued = b.chainSupply.chainValueZat;
    // Consensus identity: issued supply + NSM balance = all scheduled subsidy so far.
    if (!Number.isSafeInteger(nsm) || !Number.isSafeInteger(issued) || BigInt(nsm) + BigInt(issued) !== cumulativeScheduled(h, net)) {
      throw new Error(`block ${h}: supply plus NSM balance does not match the subsidy schedule`);
    }
    // Only Blockchair has the fee sum. Skip it after a timeout, so nobody waits for a second one.
    let feesPerDay = null;
    if (!blockchairSilent) try {
      const n = 7 * BLOCKS_PER_DAY_NU7;
      const agg = await getJson(`https://api.blockchair.com/zcash/blocks?a=sum(fee_total),count()&q=id(${h - n + 1}..${h})`);
      const row = agg.data[0];
      const count = row['count()'];
      // Near the tip Blockchair can miss a block or briefly count a replaced one, so allow 1%.
      if (Math.abs(count - n) <= n / 100) feesPerDay = row['sum(fee_total)'] / count * BLOCKS_PER_DAY_NU7 / COIN;
    } catch { /* fee measurement is optional */ }
    live = { height: h, time: b.time * 1000, nsm, issued, feesPerDay, fetchedAt: Date.now() };
    showLive();
    return true;
  } catch (err) {
    console.warn('live chain data:', err);
    st.textContent = 'Live data unavailable, try again soon';
    return false;
  }
}

// ---------- exports ----------
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function assumptionText() {
  const parts = [];
  const from = state.start === 'live' && live ? `from block ${int(live.height + 1)}` : 'from NU7 activation';
  if (state.removal) parts.push(`${state.removal} ZEC/day removed ${from}`);
  const averageFees = state.start === 'live' && live && live.feesPerDay == null && state.fees === FEES_AVERAGE;
  if (state.fees) parts.push(`${state.fees} ZEC/day in fees${averageFees ? ', the NU7 to NU8 average' : ''} (60% to the NSM)`);
  if (state.burn) parts.push(`${state.burn} ZEC/day ZIP 233 removals from NU8`);
  for (const e of activeEvents(startHeight())) parts.push(`${int(e.zec)} ZEC removed at block ${int(e.height)}${e.label === 'ZIP 1018' ? ' (ZIP 1018)' : ''}`);
  const start = state.start === 'live' && live ? "Starts from today's chain. " : '';
  return `${start}${parts.length ? `Assumes ${parts.join('; ')}.` : 'Assumes no removals from circulation.'}`;
}
$('dl-svg').addEventListener('click', () => {
  const r = lastExact;
  if (!r) return;
  const x = r.samples.height.map(yearOf);
  const note = [`Mainnet. 25 s blocks from NU7 (height ${int(net.nu7)}); NSM seeded with 368.58445520 ZEC; reissuance from height ${int(R)} at 1375/10^10 per block.`, 'Generated by zip237-sim (exact zatoshi, checked against Zebra).'];
  download('zip-0237-block_subsidy.svg', lineChart({
    title: 'Block subsidy: existing halving schedule vs ZIP 237', subtitle: assumptionText(),
    xLabel: 'Year', yLabel: 'Block subsidy per block (ZEC)', note,
    series: [
      { name: 'Existing schedule (ScheduledBlockSubsidy)', color: '#1f6fd1', x, y: r.samples.scheduled.map((v) => v / COIN), step: true },
      { name: 'ZIP 237 (scheduled + AdditionalBlockSubsidy)', color: '#d9581b', x, y: r.samples.scheduled.map((v, i) => (v + r.samples.additional[i]) / COIN), step: true, dash: '7 4' },
    ],
  }), 'image/svg+xml');
  download('zip-0237-balance.svg', lineChart({
    title: 'NSM Value Balance over time under ZIP 237', subtitle: assumptionText(),
    xLabel: 'Year', yLabel: 'NSM Value Balance (ZEC)', note,
    series: [{ name: 'NSM Value Balance', color: '#d9581b', x, y: r.samples.nsm.map((v) => v / COIN) }],
  }), 'image/svg+xml');
});
$('dl-csv').addEventListener('click', () => {
  const r = lastExact;
  if (!r) return;
  const s = r.samples;
  const rows = ['height,date,scheduled_zat,additional_zat,nsm_value_balance_zat,issued_supply_zat,removed_total_zat'];
  for (let i = 0; i < s.height.length; i++) rows.push([s.height[i], dateOf(s.height[i]), s.scheduled[i], s.additional[i], s.nsm[i], s.issued[i], s.removed[i]].join(','));
  download('zip237-simulation.csv', rows.join('\n') + '\n', 'text/csv');
});
$('share').addEventListener('click', async () => {
  writeHash();
  try { await navigator.clipboard.writeText(location.href); $('share').textContent = 'Link copied'; } catch { $('share').textContent = 'Copy the address bar'; }
  setTimeout(() => { $('share').textContent = 'Copy link'; }, 1500);
});
$('reset-zoom').addEventListener('click', () => domain.reset());

// ---------- start ----------
if (scenarioKey() === JSON.stringify({ ...DEFAULTS, end: undefined })) { presetName = 'zip'; presetSnapshot = scenarioKey(); }
syncControls();
// Settings under "More options" must not be active and out of sight.
$('more').open = state.events.length > 0 || state.zip1018Height !== DEFAULTS.zip1018Height;
if (state.start === 'live') {
  fetchLive().then((ok) => { if (!ok) state.start = 'spec'; syncControls(); run(); });
} else {
  run();
}

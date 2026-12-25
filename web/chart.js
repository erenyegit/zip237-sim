// Small interactive SVG line chart: crosshair tooltip, drag to zoom on x,
// double-click to reset. Several charts can share one x-domain.
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};

function niceStep(range, target) {
  const raw = range / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

export class XDomain {
  constructor() { this.full = [0, 1]; this.view = null; this.listeners = new Set(); }
  setFull(a, b) { this.full = [a, b]; if (this.view && (this.view[0] < a || this.view[1] > b)) this.view = null; this.emit(); }
  zoom(a, b) { if (b - a > 1e-6) { this.view = [a, b]; this.emit(); } }
  reset() { this.view = null; this.emit(); }
  get() { return this.view ?? this.full; }
  emit() { for (const f of this.listeners) f(); }
}

export class LineChart {
  /**
   * opts: { container, yLabel, yFormat(v), domain: XDomain, xFormat(x), tooltipRows(i) }
   */
  constructor(opts) {
    Object.assign(this, opts);
    this.series = [];
    this.svg = el('svg', { class: 'chart', role: 'img', 'aria-label': opts.yLabel });
    this.container.appendChild(this.svg);
    this.tip = document.createElement('div');
    this.tip.className = 'tip';
    this.container.appendChild(this.tip);
    this.domain.listeners.add(() => this.draw());
    new ResizeObserver(() => this.draw()).observe(this.container);
    this.bind();
  }

  setData(x, series) { this.x = x; this.series = series; this.draw(); }

  layout() {
    const w = this.container.clientWidth || 600;
    const h = Math.max(220, Math.min(340, w * 0.45));
    return { w, h, m: { top: 12, right: 16, bottom: 30, left: 70 } };
  }

  draw() {
    const svg = this.svg;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (!this.x || !this.x.length) return;
    const { w, h, m } = this.layout();
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('width', w);
    svg.setAttribute('height', h);
    const W = w - m.left - m.right;
    const H = h - m.top - m.bottom;
    const [x0, x1] = this.domain.get();
    const x = this.x;
    let i0 = 0;
    while (i0 < x.length - 1 && x[i0 + 1] < x0) i0++;
    let i1 = x.length - 1;
    while (i1 > 0 && x[i1 - 1] > x1) i1--;
    let ymax = 0;
    for (const s of this.series) for (let i = i0; i <= i1; i++) if (s.y[i] > ymax) ymax = s.y[i];
    const step = niceStep(ymax || 1, 5);
    const y1 = Math.ceil((ymax || 1) / step) * step;
    const X = (v) => m.left + ((v - x0) / (x1 - x0)) * W;
    const Y = (v) => m.top + H - (v / y1) * H;
    this.geom = { m, W, H, X, Y, x0, x1, i0, i1 };

    const grid = el('g', { class: 'grid' }, svg);
    for (let v = 0; v <= y1 + step / 2; v += step) {
      el('line', { x1: m.left, x2: m.left + W, y1: Y(v), y2: Y(v) }, grid);
      const t = el('text', { x: m.left - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'tick' }, grid);
      t.textContent = this.yFormat(v, step);
    }
    const xs = niceStep(x1 - x0, Math.max(3, Math.floor(W / 90)));
    for (let v = Math.ceil(x0 / xs) * xs; v <= x1; v += xs) {
      const t = el('text', { x: X(v), y: m.top + H + 20, 'text-anchor': 'middle', class: 'tick' }, grid);
      t.textContent = xs < 1 ? v.toFixed(1) : String(Math.round(v));
    }
    el('line', { x1: m.left, x2: m.left + W, y1: m.top + H, y2: m.top + H, class: 'axis' }, svg);

    const clipId = `clip${Math.random().toString(36).slice(2)}`;
    const clip = el('clipPath', { id: clipId }, el('defs', {}, svg));
    el('rect', { x: m.left, y: m.top - 2, width: W, height: H + 4 }, clip);
    const plot = el('g', { 'clip-path': `url(#${clipId})` }, svg);
    const lo = Math.max(0, i0 - 1);
    const hi = Math.min(x.length - 1, i1 + 1);
    for (const s of this.series) {
      let d = '';
      for (let i = lo; i <= hi; i++) {
        const px = X(x[i]).toFixed(1);
        const py = Y(s.y[i]).toFixed(1);
        d += i === lo ? `M${px},${py}` : s.step ? `H${px}V${py}` : `L${px},${py}`;
      }
      el('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-dasharray': s.dash ?? '' }, plot);
    }
    // Marker labels: stack a label one row lower when it would collide with the previous one.
    let lastEnd = -Infinity;
    let row = 0;
    const visible = (this.markers ?? []).filter((mk) => mk.x >= x0 && mk.x <= x1).sort((a, b) => a.x - b.x);
    for (const mk of visible) {
      const px = X(mk.x);
      el('line', { x1: px, x2: px, y1: m.top, y2: m.top + H, class: 'marker' }, svg);
      row = px + 4 < lastEnd ? row + 1 : 0;
      const t = el('text', { x: px + 4, y: m.top + 12 + row * 14, class: 'marker-label' }, svg);
      t.textContent = mk.label;
      lastEnd = px + 4 + mk.label.length * 6.2;
    }
    this.hover = el('g', { class: 'hover', visibility: 'hidden' }, svg);
    el('line', { y1: m.top, y2: m.top + H, class: 'crosshair' }, this.hover);
    this.dots = this.series.map((s) => el('circle', { r: 4.5, fill: s.color, stroke: 'var(--surface)', 'stroke-width': 2 }, this.hover));
    this.brush = el('rect', { y: m.top, height: H, class: 'brush', visibility: 'hidden' }, svg);
    this.overlay = el('rect', { x: m.left, y: m.top, width: W, height: H, fill: 'transparent', class: 'overlay' }, svg);
  }

  bind() {
    let dragFrom = null;
    const xAt = (ev) => {
      const r = this.svg.getBoundingClientRect();
      const px = ev.clientX - r.left;
      const { m, W, x0, x1 } = this.geom;
      return x0 + ((Math.min(Math.max(px, m.left), m.left + W) - m.left) / W) * (x1 - x0);
    };
    this.svg.addEventListener('pointerdown', (ev) => {
      if (!this.geom) return;
      dragFrom = xAt(ev);
      this.svg.setPointerCapture(ev.pointerId);
    });
    this.svg.addEventListener('pointermove', (ev) => {
      if (!this.geom || !this.x) return;
      const xv = xAt(ev);
      if (dragFrom !== null) {
        const { X } = this.geom;
        const a = Math.min(dragFrom, xv);
        const b = Math.max(dragFrom, xv);
        this.brush.setAttribute('x', X(a));
        this.brush.setAttribute('width', Math.max(0, X(b) - X(a)));
        this.brush.setAttribute('visibility', 'visible');
      }
      this.showTip(xv, ev);
    });
    this.svg.addEventListener('pointerup', (ev) => {
      if (dragFrom === null) return;
      const xv = xAt(ev);
      const a = Math.min(dragFrom, xv);
      const b = Math.max(dragFrom, xv);
      dragFrom = null;
      this.brush.setAttribute('visibility', 'hidden');
      const { x0, x1 } = this.geom;
      if (b - a > (x1 - x0) / 100) this.domain.zoom(a, b);
    });
    this.svg.addEventListener('pointerleave', () => {
      if (this.hover) this.hover.setAttribute('visibility', 'hidden');
      this.tip.style.display = 'none';
    });
    this.svg.addEventListener('dblclick', () => this.domain.reset());
  }

  showTip(xv, ev) {
    const x = this.x;
    let lo = 0;
    let hi = x.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (x[mid] <= xv) lo = mid; else hi = mid; }
    const i = Math.abs(x[hi] - xv) < Math.abs(x[lo] - xv) ? hi : lo;
    const { X, Y } = this.geom;
    const px = X(x[i]);
    this.hover.setAttribute('visibility', 'visible');
    this.hover.firstChild.setAttribute('x1', px);
    this.hover.firstChild.setAttribute('x2', px);
    this.series.forEach((s, k) => { this.dots[k].setAttribute('cx', px); this.dots[k].setAttribute('cy', Y(s.y[i])); });
    this.tip.innerHTML = this.tooltipRows(i, this.series);
    this.tip.style.display = 'block';
    const cr = this.container.getBoundingClientRect();
    const tw = this.tip.offsetWidth;
    let left = ev.clientX - cr.left + 14;
    if (left + tw > cr.width) left = ev.clientX - cr.left - tw - 14;
    this.tip.style.left = `${Math.max(0, left)}px`;
    this.tip.style.top = `${Math.max(0, ev.clientY - cr.top - 10)}px`;
  }
}

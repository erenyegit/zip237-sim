// Minimal dependency-free SVG line chart for the ZIP 237 graphs.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function niceStep(range, target) {
  const raw = range / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

function fmt(v, step) {
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  return v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

// Break text into lines of at most `max` characters, at spaces.
function wrap(text, max) {
  const lines = [''];
  for (const word of String(text).split(' ')) {
    const last = lines[lines.length - 1];
    if (last && last.length + 1 + word.length > max) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  return lines;
}

/**
 * series: [{ name, color, x: number[] (years), y: number[], step?: boolean, dash?: string }]
 */
export function lineChart({ title, subtitle, xLabel, yLabel, series, note, width = 960, height = 540, yMin }) {
  // A long subtitle gets more lines, and the image grows by the same amount.
  const subtitleLines = subtitle ? wrap(subtitle, Math.floor((width - 120) / 6.7)) : [];
  const extra = Math.max(0, subtitleLines.length - 1) * 18;
  height += extra;
  const m = { top: (subtitle ? 78 : 58) + extra, right: 28, bottom: note ? 108 : 64, left: 92 };
  const W = width - m.left - m.right;
  const H = height - m.top - m.bottom;

  const xs = series.flatMap((s) => s.x);
  const ys = series.flatMap((s) => s.y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  let y0 = yMin ?? Math.min(0, ...ys);
  let y1 = Math.max(...ys);
  const yStep = niceStep(y1 - y0 || 1, 6);
  y1 = Math.ceil(y1 / yStep) * yStep;
  y0 = Math.floor(y0 / yStep) * yStep;
  const X = (v) => m.left + ((v - x0) / (x1 - x0)) * W;
  const Y = (v) => m.top + H - ((v - y0) / (y1 - y0)) * H;

  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Helvetica, Arial, sans-serif">`);
  out.push(`<rect width="100%" height="100%" fill="#ffffff"/>`);
  out.push(`<text x="${m.left}" y="30" font-size="19" font-weight="600" fill="#1a1a1a">${esc(title)}</text>`);
  subtitleLines.forEach((line, i) => out.push(`<text x="${m.left}" y="${54 + i * 18}" font-size="13.5" fill="#555">${esc(line)}</text>`));

  // Grid and y ticks.
  for (let v = y0; v <= y1 + yStep / 2; v += yStep) {
    const y = Y(v);
    out.push(`<line x1="${m.left}" x2="${m.left + W}" y1="${y}" y2="${y}" stroke="#e6e6e6" stroke-width="1"/>`);
    out.push(`<text x="${m.left - 8}" y="${y + 4}" font-size="12" fill="#666" text-anchor="end">${fmt(v, yStep)}</text>`);
  }
  // x ticks (years).
  const xStep = niceStep(x1 - x0, 10);
  for (let v = Math.ceil(x0 / xStep) * xStep; v <= x1; v += xStep) {
    const x = X(v);
    out.push(`<line x1="${x}" x2="${x}" y1="${m.top + H}" y2="${m.top + H + 5}" stroke="#999"/>`);
    out.push(`<text x="${x}" y="${m.top + H + 20}" font-size="12" fill="#666" text-anchor="middle">${Math.round(v)}</text>`);
  }
  out.push(`<line x1="${m.left}" x2="${m.left + W}" y1="${m.top + H}" y2="${m.top + H}" stroke="#999"/>`);

  // Axis labels.
  out.push(`<text x="${m.left + W / 2}" y="${m.top + H + 44}" font-size="13" fill="#333" text-anchor="middle">${esc(xLabel)}</text>`);
  out.push(`<text transform="translate(22 ${m.top + H / 2}) rotate(-90)" font-size="13" fill="#333" text-anchor="middle">${esc(yLabel)}</text>`);

  // Series.
  for (const s of series) {
    let d = '';
    for (let i = 0; i < s.x.length; i++) {
      const px = X(s.x[i]).toFixed(1);
      const py = Y(s.y[i]).toFixed(1);
      if (i === 0) d += `M${px},${py}`;
      else if (s.step) d += `H${px}V${py}`;
      else d += `L${px},${py}`;
    }
    out.push(`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`);
  }

  // Legend (top right, inside plot).
  if (series.length > 1) {
    let ly = m.top + 14;
    const lx = m.left + W - 330;
    for (const s of series) {
      out.push(`<line x1="${lx}" x2="${lx + 26}" y1="${ly - 4}" y2="${ly - 4}" stroke="${s.color}" stroke-width="2.5"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`);
      out.push(`<text x="${lx + 34}" y="${ly}" font-size="12.5" fill="#333">${esc(s.name)}</text>`);
      ly += 20;
    }
  }

  if (note) {
    const lines = Array.isArray(note) ? note : [note];
    lines.forEach((line, i) => out.push(`<text x="${m.left}" y="${height - 14 - (lines.length - 1 - i) * 16}" font-size="11.5" fill="#777">${esc(line)}</text>`));
  }
  out.push('</svg>');
  return out.join('\n');
}

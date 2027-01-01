import test from 'node:test';
import assert from 'node:assert/strict';
import { lineChart } from '../src/svg.js';

const chart = (subtitle) => lineChart({ title: 't', subtitle, xLabel: 'x', yLabel: 'y', series: [{ name: 's', color: '#000', x: [0, 1], y: [0, 1] }] });
const subtitleLines = (svg) => [...svg.matchAll(/font-size="13.5" fill="#555">([^<]*)</g)].map((m) => m[1]);

test('a long chart subtitle is split into lines and no word is lost', () => {
  const long = Array.from({ length: 12 }, (_, i) => `50,000 ZEC removed at block ${3_788_714 + i}`).join('; ');
  const svg = chart(long);
  const lines = subtitleLines(svg);
  assert.equal(lines.join(' '), long);
  assert.ok(lines.length > 1 && lines.every((l) => l.length <= 125));
  assert.match(svg, new RegExp(`height="${540 + (lines.length - 1) * 18}"`));
});

test('a short chart subtitle stays on one line', () => {
  const svg = chart('Assumes 100 ZEC/day removed from NU7 activation.');
  assert.equal(subtitleLines(svg).length, 1);
  assert.match(svg, /height="540"/);
});

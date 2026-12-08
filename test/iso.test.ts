import test from 'node:test';
import assert from 'node:assert/strict';
import { renderIsoSvg, explodeOffsets, layoutLabels, type IsoPartProps } from '../src/pipeline/iso.js';

const pump: IsoPartProps = {
  title: '整机装配',
  mode: 'assembled',
  parts: [
    { id: 'casing', label: '泵体', shape: 'box', pos: { x: 0, y: 0, z: 0 }, size: { w: 230, d: 230, h: 70 }, tone: 'base' },
    { id: 'cover', label: '端盖', shape: 'box', pos: { x: 0, y: 0, z: 72 }, size: { w: 230, d: 230, h: 20 }, tone: 'muted' },
    { id: 'drive', label: '主动齿轮', shape: 'gear', pos: { x: 65, y: 15, z: 12 }, size: { w: 100, d: 100, h: 45 }, tone: 'accent' },
    { id: 'idler', label: '从动齿轮', shape: 'gear', pos: { x: 65, y: 115, z: 12 }, size: { w: 100, d: 100, h: 45 }, tone: 'muted' },
    { id: 'motor', label: '电机', shape: 'cylinder', pos: { x: 236, y: 70, z: 0 }, size: { w: 90, d: 90, h: 92 }, tone: 'muted' },
    { id: 'inlet', label: '吸入管', shape: 'pipe', pos: { x: 35, y: -128, z: 12 }, size: { w: 80, d: 80, h: 92 }, tone: 'base' },
  ],
};

test('iso: rendering is deterministic and free of wall-clock randomness', () => {
  const a = renderIsoSvg(pump);
  const b = renderIsoSvg(pump);
  assert.equal(a, b);
  for (const banned of ['Math.random', 'Date.now', 'performance.now']) {
    assert.ok(!a.includes(banned), `output must not contain ${banned}`);
  }
  // no ISO timestamp / epoch-looking residue
  assert.ok(!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(a), 'output must not carry a timestamp');
  assert.match(a, /^<svg class="iso-svg"/);
  assert.match(a, /<\/svg>$/);
});

test('iso: exploded offsets derive from the centroid when none are given', () => {
  const parts = [
    { id: 'a', label: '', shape: 'box' as const, pos: { x: 0, y: 0, z: 0 }, size: { w: 100, d: 100, h: 100 } },
    { id: 'b', label: '', shape: 'box' as const, pos: { x: 300, y: 0, z: 0 }, size: { w: 100, d: 100, h: 100 } },
  ];
  const offs = explodeOffsets(parts);
  assert.equal(offs.length, 2);
  // the two boxes sit on opposite sides of the centroid, so they part along x
  assert.ok(offs[0]!.x < 0, `first part should move -x, got ${offs[0]!.x}`);
  assert.ok(offs[1]!.x > 0, `second part should move +x, got ${offs[1]!.x}`);
  assert.ok(Math.abs(offs[0]!.z) > 0 || Math.abs(offs[0]!.x) > 0, 'parts must separate');
});

test('iso: an explicit offset replaces the automatic explosion', () => {
  const parts = [
    { id: 'a', shape: 'box' as const, pos: { x: 0, y: 0, z: 0 }, offset: { x: 10, y: 20, z: 30 } },
    { id: 'b', shape: 'box' as const, pos: { x: 300, y: 0, z: 0 } },
  ];
  const offs = explodeOffsets(parts);
  assert.deepEqual(offs[0], { x: 10, y: 20, z: 30 });
  // the part without an offset still explodes away from the centroid
  assert.notDeepEqual(offs[1], { x: 0, y: 0, z: 0 });
});

test('iso: at most eight parts are rendered and extra parts never throw', () => {
  const parts = Array.from({ length: 11 }, (_, i) => ({
    id: `p${i}`,
    label: `零件${i}`,
    shape: 'box' as const,
    pos: { x: i * 120, y: 0, z: 0 },
    size: { w: 80, d: 80, h: 80 },
  }));
  const svg = renderIsoSvg({ parts });
  const rendered = [...svg.matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(rendered.length, 8);
  assert.deepEqual(rendered.sort(), ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
});

test('iso: cutaway keeps visible faces and emits the section hatch', () => {
  const svg = renderIsoSvg({ ...pump, mode: 'cutaway' });
  assert.ok(svg.includes('id="iso-cut"'), 'cutaway needs a cut clip path');
  assert.ok(svg.includes('id="iso-hatch"'), 'cutaway needs a hatch pattern');
  const polys = [...svg.matchAll(/<polygon points="([^"]*)"/g)];
  assert.ok(polys.length > 0, 'cutaway must still draw faces');
  for (const m of polys) {
    assert.ok(/\d/.test(m[1]!), `polygon must have coordinates, got "${m[1]}"`);
  }
  // the section bands are clipped per part, one clip each
  const clips = [...svg.matchAll(/id="iso-sil-\d+"/g)];
  assert.ok(clips.length >= 4, 'each part needs its own silhouette clip');
});

test('iso: label columns stay sorted by anchor height so leaders cannot cross', () => {
  const anchors = [
    { anchor: { x: 900, y: 520 }, label: '低' },
    { anchor: { x: 120, y: 300 }, label: '高' },
    { anchor: { x: 840, y: 140 }, label: '顶' },
    { anchor: { x: 160, y: 600 }, label: '底' },
  ];
  const slots = layoutLabels(anchors);
  for (const side of ['left', 'right'] as const) {
    const ys = slots.filter((s) => s.side === side).map((s) => s.y);
    for (let i = 1; i < ys.length; i++) assert.ok(ys[i]! > ys[i - 1]!, `${side} column must ascend`);
  }
  // anchors are sorted by height at their own x, not globally: the left column
  // receives 高 then 底, the right column 顶 then 低
  const left = slots.filter((s) => s.side === 'left').map((s) => s.label);
  const right = slots.filter((s) => s.side === 'right').map((s) => s.label);
  assert.deepEqual(left, ['高', '底']);
  assert.deepEqual(right, ['顶', '低']);
});

test('iso: the emitted leaders carry the sorted side/y order', () => {
  const svg = renderIsoSvg(pump);
  const leaders = [...svg.matchAll(/data-label="([^"]*)" data-side="(left|right)" data-y="([\d.]+)"/g)].map(
    (m) => ({ label: m[1]!, side: m[2]!, y: Number(m[3]) }),
  );
  assert.ok(leaders.length >= 4, 'every labelled part gets a leader');
  for (const side of ['left', 'right']) {
    const ys = leaders.filter((l) => l.side === side).map((l) => l.y);
    for (let i = 1; i < ys.length; i++) assert.ok(ys[i]! > ys[i - 1]!, `${side} leaders must ascend`);
  }
});

test('iso: portrait gutter pushes labels inward and a forced side uses one column', () => {
  const plain = renderIsoSvg(pump);
  const portrait = renderIsoSvg(pump, { gutter: 56, labelSide: 'left' });
  const leftX = (svg: string): number => {
    const m = svg.match(/<text class="iso-label" x="([\d.]+)"[^>]*text-anchor="start"/);
    return m ? Number(m[1]) : NaN;
  };
  assert.ok(leftX(portrait) > leftX(plain), 'gutter must move the left label column inward');
  const sides = [...portrait.matchAll(/data-side="(left|right)"/g)].map((m) => m[1]);
  assert.ok(sides.length > 0);
  assert.ok(sides.every((s) => s === 'left'), 'portrait mode must keep every label on the left');
});

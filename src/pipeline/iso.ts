/**
 * Deterministic isometric (2.5D) diagram generator.
 *
 * Everything here is a pure function of the props: no Math.random, no wall clock,
 * no network. Geometry is projected with a fixed 2:1 isometric matrix, extruded
 * into flat-shaded solids and emitted as a single inline SVG string.
 *
 * World axes: +x runs to the lower-right of the screen, +y to the lower-left,
 * +z straight up. Parts are described by a footprint profile (list of local
 * [x, y] points) plus a height, which covers box / cylinder / gear / pipe with
 * one extrusion routine.
 */

export type IsoShape = 'box' | 'cylinder' | 'gear' | 'pipe';
export type IsoTone = 'base' | 'accent' | 'muted';
export type IsoMode = 'assembled' | 'exploded' | 'cutaway';

export interface IsoVec {
  x?: number;
  y?: number;
  z?: number;
}

export interface IsoSize {
  w?: number;
  d?: number;
  h?: number;
}

export interface IsoPartSpec {
  id?: string;
  label?: string;
  shape?: IsoShape;
  pos?: IsoVec;
  size?: IsoSize;
  tone?: IsoTone;
  offset?: IsoVec;
  /** Hide the leader line for this part while keeping the solid. */
  quiet?: boolean;
}

export interface IsoPartProps {
  title?: string;
  mode?: IsoMode;
  parts?: IsoPartSpec[];
}

export interface IsoRenderOptions {
  /**
   * Extra inset (viewBox units) applied to the label columns on both sides.
   * Portrait canvases pass a positive gutter so labels stay clear of platform
   * UI rails; the drawing area shrinks by the same amount.
   */
  gutter?: number;
  /**
   * Force every label into one column. Portrait canvases use 'left': platform
   * action rails reserve the right edge, so no text may sit there — the drawing
   * itself may still use the full width.
   */
  labelSide?: 'left' | 'right';
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Pt {
  x: number;
  y: number;
}

interface Face {
  pts: Vec3[];
  shade: 'top' | 'left' | 'right';
  tone: IsoTone;
}

interface BuiltPart {
  id: string;
  label: string;
  tone: IsoTone;
  shape: IsoShape;
  faces: Face[];
  /** centre of the top face, world space — anchor for callout leaders */
  anchor: Vec3;
  /** body diagonal, used to size the cutaway hatch */
  radius: number;
}

const COS30 = Math.sqrt(3) / 2;
const SIN30 = 0.5;

const VIEW_W = 1200;
const VIEW_H = 760;
const PAD = 56;
/** Must match the --fs-iso token; layout maths below depends on it. */
const LABEL_FS = 34;
const LABEL_GAP = 30;

const num = (v: unknown, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const round1 = (n: number): string => String(Math.round(n * 10) / 10);

const poly = (pts: Pt[]): string =>
  pts.map((p) => `${round1(p.x)},${round1(p.y)}`).join(' ');

const proj = (v: Vec3): Pt => ({ x: (v.x - v.y) * COS30, y: (v.x + v.y) * SIN30 - v.z });

/** Rough advance width in px for a label at LABEL_FS; CJK taken as 1em. */
function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    w += code > 0x2e80 ? LABEL_FS : LABEL_FS * 0.56;
  }
  return w;
}

/**
 * Extruded prism profile. Returned counter-clockwise so the outward normal of
 * edge (a -> b) is (dy, -dx).
 */
function profileOf(shape: IsoShape, w: number, d: number): Array<[number, number]> {
  const cx = w / 2;
  const cy = d / 2;
  if (shape === 'box') {
    return [
      [0, 0],
      [w, 0],
      [w, d],
      [0, d],
    ];
  }
  if (shape === 'gear') {
    const r = Math.min(w, d) / 2;
    const teeth = Math.max(6, Math.min(14, Math.round(r / 9)));
    const root = r * 0.74;
    const n = teeth * 4;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const phase = i % 4;
      const rad = phase === 1 || phase === 2 ? r : root;
      pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
    }
    return pts;
  }
  // cylinder / pipe share the same (near circular) prism; the pipe adds a bore.
  const r = Math.min(w, d) / 2;
  const n = 28;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

function buildPart(spec: IsoPartSpec, fallbackIndex: number, offset: Vec3): BuiltPart {
  const shape: IsoShape =
    spec.shape === 'cylinder' || spec.shape === 'gear' || spec.shape === 'pipe'
      ? spec.shape
      : 'box';
  const size = {
    w: Math.max(1, num(spec.size?.w, 120)),
    d: Math.max(1, num(spec.size?.d, 120)),
    h: Math.max(1, num(spec.size?.h, 120)),
  };
  const base = {
    x: num(spec.pos?.x, 0) + offset.x,
    y: num(spec.pos?.y, 0) + offset.y,
    z: num(spec.pos?.z, 0) + offset.z,
  };
  const tone: IsoTone =
    spec.tone === 'accent' || spec.tone === 'muted' ? spec.tone : 'base';
  const profile = profileOf(shape, size.w, size.d);
  const at = (p: [number, number], z: number): Vec3 => ({ x: base.x + p[0], y: base.y + p[1], z });

  const faces: Face[] = [];
  const top = profile.map((p) => at(p, base.z + size.h));
  faces.push({ pts: top, shade: 'top', tone });

  const n = profile.length;
  for (let i = 0; i < n; i++) {
    const a = profile[i]!;
    const b = profile[(i + 1) % n]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = dy / len;
    const ny = -dx / len;
    // Camera sits on +x/+y/+z: walls with nx+ny <= 0 face away.
    if (nx + ny <= 0.001) continue;
    const shade = nx - ny > 0 ? 'right' : 'left';
    faces.push({
      pts: [at(a, base.z), at(b, base.z), at(b, base.z + size.h), at(a, base.z + size.h)],
      shade,
      tone,
    });
  }

  if (shape === 'pipe') {
    // A darker bore on the top face sells the hollow section.
    const boreR = Math.min(size.w, size.d) * 0.3;
    const bore: Array<[number, number]> = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      bore.push([size.w / 2 + Math.cos(a) * boreR, size.d / 2 + Math.sin(a) * boreR]);
    }
    faces.push({ pts: bore.map((p) => at(p, base.z + size.h + 0.4)), shade: 'left', tone: 'muted' });
  }

  return {
    id: String(spec.id ?? `part-${fallbackIndex + 1}`),
    label: String(spec.label ?? '').trim(),
    tone,
    shape,
    faces,
    anchor: at([size.w / 2, size.d / 2], base.z + size.h),
    radius: Math.hypot(size.w, size.d, size.h) / 2,
  };
}

export function explodeOffsets(parts: IsoPartSpec[]): Vec3[] {
  const centres = parts.map((p) => ({
    x: num(p.pos?.x, 0) + num(p.size?.w, 120) / 2,
    y: num(p.pos?.y, 0) + num(p.size?.d, 120) / 2,
    z: num(p.pos?.z, 0) + num(p.size?.h, 120) / 2,
  }));
  const c = centres.reduce(
    (a, b) => ({ x: a.x + b.x / centres.length, y: a.y + b.y / centres.length, z: a.z + b.z / centres.length }),
    { x: 0, y: 0, z: 0 },
  );
  const GAP = 96;
  return parts.map((p, i) => {
    if (p.offset) {
      return { x: num(p.offset.x, 0), y: num(p.offset.y, 0), z: num(p.offset.z, 0) };
    }
    const d = { x: centres[i]!.x - c.x, y: centres[i]!.y - c.y, z: centres[i]!.z - c.z };
    const len = Math.hypot(d.x, d.y, d.z);
    if (len < 1) return { x: 0, y: 0, z: GAP * 0.5 * (1 + i * 0.1) };
    const k = (GAP * (1 + i * 0.12)) / len;
    // Bias the separation upward so the stack stays readable.
    return { x: d.x * k, y: d.y * k, z: d.z * k * 1.35 };
  });
}

const TONE_FILL: Record<IsoTone, { top: string; left: string; right: string }> = {
  base: {
    top: 'var(--color-iso-base-top)',
    left: 'var(--color-iso-base-left)',
    right: 'var(--color-iso-base-right)',
  },
  accent: {
    top: 'var(--color-iso-accent-top)',
    left: 'var(--color-iso-accent-left)',
    right: 'var(--color-iso-accent-right)',
  },
  muted: {
    top: 'var(--color-iso-muted-top)',
    left: 'var(--color-iso-muted-left)',
    right: 'var(--color-iso-muted-right)',
  },
};

interface Fitted {
  pt: (v: Vec3) => Pt;
}

function fitter(points: Pt[], inset: { left: number; right: number }): Fitted {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    maxX = 1;
    minY = 0;
    maxY = 1;
  }
  const availW = VIEW_W - PAD - inset.left - PAD - inset.right;
  const availH = VIEW_H - PAD * 2;
  const s = Math.min(availW / Math.max(1, maxX - minX), availH / Math.max(1, maxY - minY));
  const tx = PAD + inset.left + (availW - (maxX - minX) * s) / 2 - minX * s;
  const ty = PAD + (availH - (maxY - minY) * s) / 2 - minY * s;
  return { pt: (v: Vec3) => { const p = proj(v); return { x: p.x * s + tx, y: p.y * s + ty }; } };
}

interface LabelSlot {
  anchor: Pt;
  label: string;
  side: 'left' | 'right';
  y: number;
}

/**
 * Put each label in a column, sorted by anchor height. Two sorted columns joined
 * by straight segments cannot cross, which is what keeps leaders legible.
 */
export function layoutLabels(
  anchors: Array<{ anchor: Pt; label: string }>,
  forceSide?: 'left' | 'right',
): LabelSlot[] {
  const centre = VIEW_W / 2;
  const slots: LabelSlot[] = [];
  for (const side of ['left', 'right'] as const) {
    const group = anchors
      .filter((a) => (forceSide ?? (a.anchor.x < centre ? 'left' : 'right')) === side)
      .sort((a, b) => a.anchor.y - b.anchor.y || a.label.localeCompare(b.label));
    const step = Math.max(LABEL_FS * 2.3, LABEL_GAP * 1.6);
    const total = (group.length - 1) * step;
    const mean = group.length ? group.reduce((s, a) => s + a.anchor.y, 0) / group.length : VIEW_H / 2;
    const top = PAD + LABEL_FS;
    const bottom = VIEW_H - PAD - LABEL_FS;
    let start = mean - total / 2;
    start = Math.max(top, Math.min(bottom - total, start));
    group.forEach((a, i) => slots.push({ anchor: a.anchor, label: a.label, side, y: start + i * step }));
  }
  return slots;
}

function insidePolygon(p: Pt, ring: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

function centroidOf(rings: Pt[][]): Pt {
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (const ring of rings) {
    for (const p of ring) {
      sx += p.x;
      sy += p.y;
      n += 1;
    }
  }
  return n ? { x: sx / n, y: sy / n } : { x: VIEW_W / 2, y: VIEW_H / 2 };
}

/**
 * Render the whole part diagram. Returns the inner markup of an <svg>-less
 * container: the component template wraps it in a sized stage.
 */
export function renderIsoSvg(props: IsoPartProps, opts: IsoRenderOptions = {}): string {
  const gutter = Math.max(0, num(opts.gutter, 0));
  const specs = Array.isArray(props.parts) ? props.parts.slice(0, 8) : [];
  const mode: IsoMode =
    props.mode === 'exploded' || props.mode === 'cutaway' ? props.mode : 'assembled';
  const offsets = mode === 'exploded' ? explodeOffsets(specs) : specs.map(() => ({ x: 0, y: 0, z: 0 }));
  const built = specs.map((s, i) => buildPart(s, i, offsets[i]!));

  const allPts = built.flatMap((p) => p.faces.flatMap((f) => f.pts));
  if (!allPts.length) {
    return '<svg class="iso-svg" viewBox="0 0 ' + VIEW_W + ' ' + VIEW_H + '" role="img"></svg>';
  }

  const labelTexts = built.map((p) => p.label).filter((s) => s.length > 0);
  const hasLabels = labelTexts.length > 0;
  const widest = labelTexts.reduce((m, s) => Math.max(m, textWidth(s)), 0);
  const columnW = hasLabels ? Math.min(280, Math.max(120, widest + 44)) + gutter : 0;
  const fit = fitter(allPts.map(proj), {
    left: columnW,
    right: opts.labelSide ? 0 : columnW,
  });

  // Painter's order: far corners first.
  const sorted = [...built].sort((a, b) => {
    const ka = a.anchor.x + a.anchor.y + a.anchor.z - a.radius;
    const kb = b.anchor.x + b.anchor.y + b.anchor.z - b.radius;
    return ka - kb;
  });

  interface Drawn {
    part: BuiltPart;
    rings: Pt[][];
  }
  const drawn: Drawn[] = sorted.map((part) => ({
    part,
    rings: part.faces.map((f) => f.pts.map(fit.pt)),
  }));

  const body: string[] = [];
  const anchors: Array<{ anchor: Pt; label: string; tone: IsoTone }> = [];
  drawn.forEach((d, index) => {
    const polys = d.part.faces
      .map((f, fi) => `<polygon points="${poly(d.rings[fi]!)}" fill="${TONE_FILL[f.tone][f.shade]}" />`)
      .join('');
    body.push(`<g class="iso-part" data-part="${d.part.id}">${polys}</g>`);
    if (!d.part.label) return;
    // A top-face anchor can be hidden under a part drawn later (a lid over a
    // casing, say). Fall back to the visible side walls when that happens.
    let anchor = fit.pt(d.part.anchor);
    const occluded = drawn
      .slice(index + 1)
      .some((above) => above.rings.some((ring) => insidePolygon(anchor, ring)));
    if (occluded) {
      const wallRings = d.rings.filter((_, fi) => d.part.faces[fi]!.shade !== 'top');
      anchor = centroidOf(wallRings);
    }
    anchors.push({ anchor, label: d.part.label, tone: d.part.tone });
  });

  // ---- cutaway -----------------------------------------------------------
  let defs = '';
  let cut = '';
  if (mode === 'cutaway') {
    const topX = VIEW_W * 0.72;
    const botX = VIEW_W * 0.5;
    const slope = (botX - topX) / VIEW_H;
    const cutX = (y: number): number => topX + slope * y;
    const keep = [
      { x: -600, y: -600 },
      { x: cutX(-600), y: -600 },
      { x: cutX(VIEW_H + 600), y: VIEW_H + 600 },
      { x: -600, y: VIEW_H + 600 },
    ];
    const hatchW = 14;
    const band = [
      { x: cutX(-600) - hatchW, y: -600 },
      { x: cutX(-600) + hatchW, y: -600 },
      { x: cutX(VIEW_H + 600) + hatchW, y: VIEW_H + 600 },
      { x: cutX(VIEW_H + 600) - hatchW, y: VIEW_H + 600 },
    ];
    // One clip per part (union of its own faces) keeps the section shading on
    // the solids instead of floating in the gaps between them.
    const partClips = drawn
      .map(
        (d, i) =>
          `<clipPath id="iso-sil-${i}" clipPathUnits="userSpaceOnUse">` +
          d.rings.map((r) => `<polygon points="${poly(r)}" />`).join('') +
          `</clipPath>`,
      )
      .join('');
    defs =
      `<defs>` +
      `<clipPath id="iso-cut" clipPathUnits="userSpaceOnUse"><polygon points="${poly(keep)}" /></clipPath>` +
      partClips +
      `<pattern id="iso-hatch" width="13" height="13" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
      `<line x1="0" y1="0" x2="0" y2="13" stroke="var(--color-iso-hatch)" stroke-width="2.6" />` +
      `</pattern>` +
      `</defs>`;
    const bands = drawn
      .map(
        (_, i) =>
          `<g clip-path="url(#iso-sil-${i})">` +
          `<polygon points="${poly(band)}" fill="var(--color-iso-cut)" />` +
          `<polygon points="${poly(band)}" fill="url(#iso-hatch)" />` +
          `</g>`,
      )
      .join('');
    cut = `<g clip-path="url(#iso-cut)">${bands}</g>`;
  }

  // ---- leaders / labels ---------------------------------------------------
  const leaders: string[] = [];
  const labels: string[] = [];
  if (hasLabels) {
    const slots = layoutLabels(anchors, opts.labelSide);
    for (const s of slots) {
      const left = s.side === 'left';
      const textX = left ? PAD - 10 + gutter : VIEW_W - PAD + 10 - gutter;
      const w = textWidth(s.label);
      const endX = left ? Math.min(textX + w + 10, s.anchor.x - 18) : Math.max(textX - w - 10, s.anchor.x + 18);
      leaders.push(
        `<g class="iso-leader" data-label="${escapeXml(s.label)}" data-side="${s.side}" data-y="${round1(s.y)}">` +
          `<line x1="${round1(s.anchor.x)}" y1="${round1(s.anchor.y)}" x2="${round1(endX)}" y2="${round1(s.y)}" />` +
          `<circle cx="${round1(s.anchor.x)}" cy="${round1(s.anchor.y)}" r="4.5" />` +
          `</g>`,
      );
      labels.push(
        `<text class="iso-label" x="${round1(textX)}" y="${round1(s.y + LABEL_FS * 0.34)}" text-anchor="${left ? 'start' : 'end'}">${escapeXml(s.label)}</text>`,
      );
    }
  }

  const bodyWrap =
    mode === 'cutaway'
      ? `<g clip-path="url(#iso-cut)">${body.join('')}</g>${cut}`
      : body.join('');

  return (
    `<svg class="iso-svg" viewBox="0 0 ${VIEW_W} ${VIEW_H}" role="img" preserveAspectRatio="xMidYMid meet">` +
    `${defs}` +
    `<g class="iso-ground"><ellipse cx="${round1(VIEW_W / 2)}" cy="${round1(VIEW_H - PAD + 14)}" rx="${round1(VIEW_W * 0.28)}" ry="18" /></g>` +
    bodyWrap +
    `<g class="iso-leaders">${leaders.join('')}</g>` +
    `<g class="iso-labels">${labels.join('')}</g>` +
    `</svg>`
  );
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

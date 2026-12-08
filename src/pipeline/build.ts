import path from 'node:path';
import { promises as fs } from 'node:fs';
import { loadKit, loadComponentAssets, tokensToCss, captionSafeZoneExempt, type LoadedKit } from '../kit/load.js';
import { projectDir, GSAP_SRC } from '../lib/paths.js';
import { readJson, writeJson, writeText, ensureDir, exists, readText } from '../lib/fsx.js';
import { sha256 } from '../lib/hash.js';
import { ensureAudio } from './audio.js';
import { renderIsoSvg, type IsoPartProps } from './iso.js';
import { renderComposition, buildBgm, buildBgmFromFile, mixAudio, muxVideo, probeDuration, concatClips, scaleVideo, tagAigc } from './render.js';
import { runCheck } from './qa.js';
import { runVisualQa } from './visualQa.js';
import { computeTimings } from './timings.js';
import { renderPreset, outputSize, needsDownscale, type Resolution } from './resolution.js';
import { loadBrand, brandLogoPath, type Brand } from '../brand/config.js';
import {
  injectBrandScenes,
  brandSceneHtml,
  watermarkHtml,
  BRAND_CSS,
  type BrandRender,
} from './brand.js';
import { aigcBadgeHtml, AIGC_CSS, AIGC_LABEL_TEXT } from './aigc.js';
import { recordAssets, licenseTable, unverifiedAssets } from '../assets/manifest.js';
import { checkDeliveredVideo, mergeCompliance } from '../compliance/deliver.js';
import { loadLlmConfig, type LlmConfig } from '../llm/config.js';
import { reviseSceneProps } from './revise.js';
import { LlmClient } from '../llm/client.js';
import { loadPricing, costFor } from '../llm/pricing.js';
import { appendUsage } from '../llm/usage.js';
import type { VisualReport } from './visualQa.js';

export interface Project {
  aspectRatio?: string;
  resolution?: string;
  aigcLabel?: boolean;
  brand?: { enabled?: boolean };
  schemaVersion: number;
  slug: string;
  state: string;
  kit: { id: string; version: string };
  fps: number;
  width: number;
  height: number;
  targetDurationS: number;
  audio: {
    voiceover: boolean;
    voice: string;
    rate: string;
    bgm: boolean;
    bgmMood: string;
    bgmVolume: number;
    bpm: number;
    bgmFile?: string;
    bgmLicense?: string;
  };
  targetPlatform?: string;
  approval: unknown;
}

export interface ScriptLine {
  id: string;
  text: string;
  pauseAfterS?: number;
}

export interface StoryboardScene {
  id: string;
  component: string;
  lineIds: string[];
  props: Record<string, unknown>;
}

export interface AudioLine {
  id: string;
  text: string;
  startS: number;
  endS: number;
  pauseAfterS: number;
  words: { w: string; s: number; e: number }[];
}

export interface AudioMeta {
  schemaVersion: number;
  fps: number;
  durationS: number;
  configHash?: string;
  voice: { provider: string; voice: string; rate: string };
  lines: AudioLine[];
  beats: { bpm: number; gridS: number; downbeats: number[]; source: string };
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const nl2br = (s: string): string => esc(s).replace(/\n/g, '<br>');

function fill(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k] ?? ''));
}

function varsFor(scene: StoryboardScene, aspect = '16:9'): Record<string, string | number> {
  const p = scene.props as Record<string, any>;
  switch (scene.component) {
    case 'title':
      return { kicker: esc(String(p.kicker ?? '')), title: nl2br(String(p.title ?? '')) };
    case 'bullets': {
      const items = (p.items ?? []) as string[];
      return {
        heading: esc(String(p.heading ?? '')),
        items: items
          .map(
            (t, i) =>
              `<div class="bullet anim"><span class="idx">${String(i + 1).padStart(2, '0')}</span><span>${esc(t)}</span></div>`,
          )
          .join(''),
      };
    }
    case 'cards': {
      const cards = (p.cards ?? []) as { tag: string; title: string; desc: string }[];
      return {
        cards: cards
          .map(
            (c) =>
              `<div class="card anim"><div class="tag">${esc(c.tag)}</div><div class="card-title">${esc(c.title)}</div><div class="card-desc">${esc(c.desc)}</div></div>`,
          )
          .join(''),
      };
    }
    case 'matrix': {
      const rows = Array.isArray(p.rows) ? (p.rows as string[]) : null;
      const cols = Array.isArray(p.cols) ? (p.cols as string[]) : null;
      if (rows?.length && cols?.length) {
        const hot = new Set(
          (Array.isArray(p.hot) ? (p.hot as unknown[]) : [])
            .filter((x): x is [number, number] => Array.isArray(x) && x.length === 2)
            .map(([r, c]) => `${r}:${c}`),
        );
        const head = [
          '<div class="matrix-corner"></div>',
          ...cols.map((c) => `<div class="matrix-col-head">${esc(String(c))}</div>`),
        ].join('');
        const body = rows
          .map((r, ri) =>
            [
              `<div class="matrix-row-head">${esc(String(r))}</div>`,
              ...cols.map(
                (_, ci) =>
                  `<div class="cell${hot.has(`${ri}:${ci}`) ? ' hot-2' : ''}" data-layout-ignore></div>`,
              ),
            ].join(''),
          )
          .join('');
        return {
          title: esc(String(p.title ?? '')),
          size: cols.length,
          tableHtml: head + body,
          legacyHtml: '',
          legendHot: esc(String(p.legendHot ?? '')),
          legendCold: esc(String(p.legendCold ?? '')),
        };
      }

      const n = Number(p.size ?? 6);
      const hotRow = Number(p.hotRow ?? -1);
      const hotCol = Number(p.hotCol ?? -1);
      const cells: string[] = [];
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          let cls = 'cell';
          if (r === hotRow && c === hotCol) cls += ' hot-2';
          else if (r === hotRow || c === hotCol) cls += ' hot-1';
          const val =
            r === hotRow || c === hotCol ? (0.4 + 0.1 * ((r * 3 + c) % 6)).toFixed(1) : '';
          cells.push(`<div class="${cls}" data-layout-ignore>${val}</div>`);
        }
      }
      return {
        title: esc(String(p.title ?? '')),
        size: n,
        tableHtml: '',
        legacyHtml: `<div class="matrix" style="--matrix-n:${n}">${cells.join('')}</div>`,
        legendHot: esc(String(p.legendHot ?? '')),
        legendCold: esc(String(p.legendCold ?? '')),
      };
    }
    case 'part': {
      const mode = p.mode === 'exploded' || p.mode === 'cutaway' ? p.mode : 'assembled';
      const kicker =
        mode === 'exploded' ? 'EXPLODED VIEW' : mode === 'cutaway' ? 'SECTION CUT' : 'ASSEMBLED VIEW';
      // Portrait canvases reserve side rails for platform UI, so pull the
      // label columns inward, keep all labels on the left and give the drawing
      // the remaining width.
      const portrait = aspect === '9:16';
      const gutter = portrait ? 56 : 0;
      return {
        kicker: esc(String(p.kicker ?? kicker)),
        title: esc(String(p.title ?? '')),
        svg: renderIsoSvg(p as IsoPartProps, {
          gutter,
          labelSide: portrait ? 'left' : undefined,
        }),
      };
    }
    case 'callout': {
      const items = Array.isArray(p.items) ? (p.items as Array<Record<string, unknown>>) : [];
      const rows = items
        .slice(0, 6)
        .map((it, i) => {
          const index = String(it.index ?? String(i + 1).padStart(2, '0'));
          const unit = it.unit === undefined || it.unit === '' ? '' : `<em class="callout-unit">${esc(String(it.unit))}</em>`;
          return `<div class="callout-item anim"><span class="callout-idx">${esc(index)}</span><span class="callout-text">${esc(String(it.text ?? ''))}</span><span class="callout-leader"></span><span class="callout-value">${esc(String(it.value ?? ''))}${unit}</span></div>`;
        })
        .join('');
      return {
        kicker: esc(String(p.kicker ?? 'PARAMETERS')),
        title: esc(String(p.title ?? '')),
        items: rows,
      };
    }
    case 'chart': {
      const labels = ((p.labels ?? []) as unknown[]).map((v) => esc(String(v)));
      const values = ((p.values ?? []) as unknown[]).map((v) => Number(v) || 0);
      const type = p.type === 'line' || p.type === 'donut' ? String(p.type) : 'bar';
      const unit = esc(String(p.unit ?? ''));
      const legend = esc(String(p.legend ?? ''));
      const W = 1100;
      const H = 420;
      const pad = 64;
      let svg = '';
      if (type === 'bar') {
        const n = Math.max(1, values.length);
        const gap = (W - pad * 2) / n;
        const bw = Math.min(110, gap * 0.58);
        const max = Math.max(1, ...values);
        const bars = values
          .map((v, i) => {
            const h = Math.max(2, (v / max) * (H - pad * 2));
            const x = pad + gap * i + (gap - bw) / 2;
            const y = H - pad - h;
            return [
              `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="var(--color-accent)"/>`,
              `<text x="${(x + bw / 2).toFixed(1)}" y="${(y - 12).toFixed(1)}" text-anchor="middle" font-size="22" fill="var(--color-text)" font-family="var(--font-mono)">${v}${unit}</text>`,
              `<text x="${(x + bw / 2).toFixed(1)}" y="${H - pad + 30}" text-anchor="middle" font-size="20" fill="var(--color-text-muted)">${labels[i] ?? ''}</text>`,
            ].join('');
          })
          .join('');
        svg = `<svg viewBox="0 0 ${W} ${H}" role="img"><line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${H - pad}" stroke="var(--color-line)" stroke-width="2"/>${bars}</svg>`;
      } else if (type === 'line') {
        const max = Math.max(1, ...values);
        const pts = values.map((v, i) => {
          const x = values.length === 1 ? W / 2 : pad + ((W - pad * 2) * i) / (values.length - 1);
          const y = H - pad - (v / max) * (H - pad * 2);
          return [x, y] as const;
        });
        const poly = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
        const dots = pts
          .map(
            ([x, y], i) =>
              `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="8" fill="var(--color-accent)"/><text x="${x.toFixed(1)}" y="${(y - 18).toFixed(1)}" text-anchor="middle" font-size="20" fill="var(--color-text)" font-family="var(--font-mono)">${values[i]}${unit}</text><text x="${x.toFixed(1)}" y="${H - pad + 30}" text-anchor="middle" font-size="20" fill="var(--color-text-muted)">${labels[i] ?? ''}</text>`,
          )
          .join('');
        svg = `<svg viewBox="0 0 ${W} ${H}" role="img"><line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${H - pad}" stroke="var(--color-line)" stroke-width="2"/><polyline points="${poly}" fill="none" stroke="var(--color-accent)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>${dots}</svg>`;
      } else {
        const pct = Math.max(0, Math.min(100, values[0] ?? 0));
        const r = 120;
        const c = 2 * Math.PI * r;
        const dash = (c * pct) / 100;
        svg = `<svg viewBox="0 0 380 380" role="img"><circle cx="190" cy="190" r="${r}" fill="none" stroke="var(--color-surface-alt)" stroke-width="28"/><circle cx="190" cy="190" r="${r}" fill="none" stroke="var(--color-accent)" stroke-width="28" stroke-dasharray="${dash.toFixed(1)} ${(c - dash).toFixed(1)}" transform="rotate(-90 190 190)"/><text x="190" y="205" text-anchor="middle" font-size="56" fill="var(--color-text)" font-family="var(--font-mono)">${pct}${unit || '%'}</text>${labels[0] ? `<text x="190" y="252" text-anchor="middle" font-size="20" fill="var(--color-text-muted)">${labels[0]}</text>` : ''}</svg>`;
      }
      return { title: esc(String(p.title ?? '')), svg, legend };
    }
    case 'stats': {
      const items = (p.items ?? []) as Array<Record<string, unknown>>;
      return {
        title: esc(String(p.title ?? '')),
        items: items
          .map(
            (it) =>
              `<div class="stat anim"><div class="stat-value">${esc(String(it.value ?? ''))}</div><div class="stat-label">${esc(String(it.label ?? ''))}</div>${
                it.delta ? `<div class="stat-delta">${esc(String(it.delta))}</div>` : ''
              }</div>`,
          )
          .join(''),
      };
    }
    case 'compare': {
      const col = (c: Record<string, unknown>): string =>
        `<div class="compare-col anim"><div class="compare-name">${esc(String(c?.name ?? ''))}</div><ul>${(
          (c?.points ?? []) as unknown[]
        )
          .map((t) => `<li>${esc(String(t))}</li>`)
          .join('')}</ul></div>`;
      return {
        title: esc(String(p.title ?? '')),
        left: col((p.left ?? {}) as Record<string, unknown>),
        right: col((p.right ?? {}) as Record<string, unknown>),
        verdict: esc(String(p.verdict ?? '')),
      };
    }
    case 'timeline': {
      const items = (p.items ?? []) as Array<Record<string, unknown>>;
      return {
        title: esc(String(p.title ?? '')),
        items: items
          .map(
            (it) =>
              `<div class="tl-item anim"><div class="tl-year">${esc(String(it.year ?? ''))}</div><div class="tl-text">${esc(String(it.text ?? ''))}</div></div>`,
          )
          .join(''),
      };
    }
    case 'steps': {
      const items = (p.items ?? []) as Array<Record<string, unknown>>;
      return {
        title: esc(String(p.title ?? '')),
        items: items
          .map(
            (it, i) =>
              `<div class="step anim"><div class="step-idx">${String(i + 1).padStart(2, '0')}</div><div class="step-title">${esc(String(it.title ?? ''))}</div>${
                it.desc ? `<div class="step-desc">${esc(String(it.desc))}</div>` : ''
              }</div>`,
          )
          .join(''),
      };
    }
    case 'quote': {
      return {
        quote: esc(String(p.quote ?? '')),
        speaker: esc(String(p.speaker ?? '')),
        role: esc(String(p.role ?? '')),
      };
    }
    default:
      throw new Error(`unknown component: ${scene.component}`);
  }
}

export function buildHtml(
  project: Project,
  audio: AudioMeta,
  timings: { scene: StoryboardScene; start: number; duration: number }[],
  componentTexts: Record<string, string>,
  brand?: BrandRender | null,
  captionExempt = false,
): string {
  const aspect = project.aspectRatio ?? '16:9';
  const resolution = aspect === '16:9' ? 'landscape' : aspect === '1:1' ? 'square' : 'portrait';
  const scenesHtml = timings
    .map((t) => {
      if (t.scene.component === 'brand') {
        return [
          `<section id="scene-${t.scene.id}" class="scene clip" data-scene="${t.scene.id}" data-start="${t.start.toFixed(3)}" data-duration="${t.duration.toFixed(3)}" data-track-index="0">`,
          brandSceneHtml(t.scene, brand ?? null),
          '</section>',
        ].join('\n');
      }
      const tpl = componentTexts[`${t.scene.component}.html`];
      if (!tpl) throw new Error(`component template missing: ${t.scene.component}.html`);
      return [
        `<section id="scene-${t.scene.id}" class="scene clip" data-scene="${t.scene.id}" data-start="${t.start.toFixed(3)}" data-duration="${t.duration.toFixed(3)}" data-track-index="0">`,
        '  <div class="scene-glow"></div>',
        fill(tpl, varsFor(t.scene, project.aspectRatio ?? '16:9')),
        '</section>',
      ].join('\n');
    })
    .join('\n');

  const captionsHtml = project.audio.voiceover
    ? audio.lines
        .map(
          (l) =>
            `<div class="caption" id="caption-${l.id}" data-caption="${l.id}"${captionExempt ? ' data-layout-allow-safe-zone' : ''} data-start="${l.startS.toFixed(3)}" data-duration="${(l.endS - l.startS).toFixed(3)}">${esc(l.text)}</div>`,
        )
        .join('\n')
    : '';

  const enters = timings
    .map((t, i) =>
      i === 0
        ? `enterVisible('[data-scene="${t.scene.id}"] .anim', 0);`
        : `enter('[data-scene="${t.scene.id}"] .anim', ${(t.start + 0.08).toFixed(3)});`,
    )
    .join('\n');
  // Long static scenes otherwise read as "nothing happens" in QA; a slow glow
  // drift keeps the frame alive without adding motion the style wouldn't use.
  const drifts = timings
    .filter((t) => t.duration > 3)
    .map(
      (t) =>
        `drift('[data-scene="${t.scene.id}"] .scene-glow', ${t.start.toFixed(3)}, ${t.duration.toFixed(3)});`,
    )
    .join('\n');
  const captionTweens = project.audio.voiceover
    ? audio.lines
        .map(
          (l) =>
            `tl.fromTo('[data-caption="${l.id}"]', { opacity: 0 }, { opacity: 1, duration: 0.18, ease: "power2.out" }, ${l.startS.toFixed(3)});`,
        )
        .join('\n')
    : '';

  return `<!doctype html>
<html lang="zh" data-aspect="${aspect}" data-resolution="${resolution}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${project.width}, height=${project.height}" />
  <link rel="stylesheet" href="kit.css" />
  <script src="vendor/gsap.min.js"></script>
</head>
<body>
  <div id="root"
       data-composition-id="main"
       data-start="0"
       data-duration="${audio.durationS.toFixed(3)}"
       data-width="${project.width}"
       data-height="${project.height}"
       data-fps="${project.fps}">
    <div class="grid-bg"></div>
    <div class="vignette"></div>
${scenesHtml}
    <div class="caption-layer">
${captionsHtml}
    </div>
    ${watermarkHtml(brand ?? null)}
    ${aigcBadgeHtml(project.aigcLabel !== false)}
  </div>  <script>
    window.__timelines = window.__timelines || {};
    const tl = gsap.timeline({ paused: true });
    const enter = (sel, at) => {
      const nodes = Array.from(document.querySelectorAll(sel));
      if (!nodes.length) return;
      tl.fromTo(nodes, { opacity: 0, y: 26 }, { opacity: 1, y: 0, duration: 0.42, ease: "power3.out", stagger: 0.06 }, at);
    };
    const enterVisible = (sel, at) => {
      const nodes = Array.from(document.querySelectorAll(sel));
      if (!nodes.length) return;
      tl.fromTo(nodes, { opacity: 1, y: 10 }, { opacity: 1, y: 0, duration: 0.42, ease: "power3.out", stagger: 0.06 }, at);
    };
    const drift = (sel, at, dur) => {
      const nodes = Array.from(document.querySelectorAll(sel));
      if (!nodes.length) return;
      tl.fromTo(nodes, { opacity: 0.4 }, { opacity: 1, duration: dur, ease: "none" }, at);
    };
${enters}
${drifts}
${captionTweens}
    tl.seek(0);
    window.__timelines["main"] = tl;
  </script>
</body>
</html>
`;
}

export interface BuildResult {
  cacheHit: boolean;
  output: string;
  inputHash: string;
  durationS: number;
  complianceBlocked?: boolean;
}

interface Timing {
  scene: StoryboardScene;
  start: number;
  duration: number;
}

export function buildSceneHtml(
  project: Project,
  audio: AudioMeta,
  timing: Timing,
  componentTexts: Record<string, string>,
  brand?: BrandRender | null,
  captionExempt = false,
): string {
  const aspect = project.aspectRatio ?? '16:9';
  const resolution = aspect === '16:9' ? 'landscape' : aspect === '1:1' ? 'square' : 'portrait';
  const isBrandScene = timing.scene.component === 'brand';
  const tpl = isBrandScene ? null : componentTexts[`${timing.scene.component}.html`];
  if (!isBrandScene && !tpl) {
    throw new Error(`component template missing: ${timing.scene.component}.html`);
  }
  const rel = (s: number): number => Math.max(0, s - timing.start);
  const sceneLines = project.audio.voiceover
    ? audio.lines.filter((l) => timing.scene.lineIds.includes(l.id))
    : [];
  const captionsHtml = sceneLines
    .map((l) => {
      const start = rel(l.startS);
      const end = Math.min(timing.duration, rel(l.endS));
      return `<div class="caption" id="caption-${l.id}" data-caption="${l.id}"${captionExempt ? ' data-layout-allow-safe-zone' : ''} data-start="${start.toFixed(3)}" data-duration="${Math.max(0.1, end - start).toFixed(3)}">${esc(l.text)}</div>`;
    })
    .join('\n');
  const captionTweens = sceneLines
    .map(
      (l) =>
        `tl.fromTo('[data-caption="${l.id}"]', { opacity: 0 }, { opacity: 1, duration: 0.18, ease: "power2.out" }, ${rel(l.startS).toFixed(3)});`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="zh" data-aspect="${aspect}" data-resolution="${resolution}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${project.width}, height=${project.height}" />
  <link rel="stylesheet" href="kit.css" />
  <script src="vendor/gsap.min.js"></script>
</head>
<body>
  <div id="root"
       data-composition-id="main"
       data-start="0"
       data-duration="${timing.duration.toFixed(3)}"
       data-width="${project.width}"
       data-height="${project.height}"
       data-fps="${project.fps}">
    <div class="grid-bg"></div>
    <div class="vignette"></div>
    <section id="scene-${timing.scene.id}" class="scene clip" data-scene="${timing.scene.id}" data-start="0" data-duration="${timing.duration.toFixed(3)}" data-track-index="0">
      <div class="scene-glow"></div>
${isBrandScene ? brandSceneHtml(timing.scene, brand ?? null) : fill(tpl!, varsFor(timing.scene, aspect))}
    </section>
    <div class="caption-layer">
${captionsHtml}
    </div>
    ${isBrandScene ? '' : watermarkHtml(brand ?? null)}
    ${isBrandScene ? '' : aigcBadgeHtml(project.aigcLabel !== false)}
  </div>
  <script>
    window.__timelines = window.__timelines || {};
    const tl = gsap.timeline({ paused: true });
    const nodes = Array.from(document.querySelectorAll('[data-scene="${timing.scene.id}"] .anim'));
    if (nodes.length) {
      tl.fromTo(nodes, { opacity: 1, y: 10 }, { opacity: 1, y: 0, duration: 0.42, ease: "power3.out", stagger: 0.06 }, 0);
    }
    const glow = document.querySelector('[data-scene="${timing.scene.id}"] .scene-glow');
    if (glow && ${timing.duration.toFixed(3)} > 3) {
      tl.fromTo(glow, { opacity: 0.4 }, { opacity: 1, duration: ${timing.duration.toFixed(3)}, ease: "none" }, 0);
    }
${captionTweens}
    tl.seek(0);
    window.__timelines["main"] = tl;
  </script>
</body>
</html>
`;
}

async function renderSceneClips(
  pdir: string,
  project: Project,
  audio: AudioMeta,
  timings: Timing[],
  componentTexts: Record<string, string>,
  css: string,
  kitRaw: string,
  quality: string,
  force: boolean,
  brand: BrandRender | null,
  resolutionPreset: string | null,
  captionExempt: boolean,
): Promise<{ clips: string[]; rendered: number; reused: number }> {
  const clips: string[] = [];
  let rendered = 0;
  let reused = 0;
  const clipDir = path.join(pdir, 'renders', 'scenes');
  const compRoot = path.join(pdir, 'renders', 'scene-comps');
  await ensureDir(clipDir);

  for (const timing of timings) {
    const sceneHtml = buildSceneHtml(project, audio, timing, componentTexts, brand, captionExempt);
    const key = sha256(
      [
        'm2.5',
        kitRaw,
        css,
        sceneHtml,
        timing.scene.id,
        timing.start.toFixed(3),
        timing.duration.toFixed(3),
        String(project.fps),
        resolutionPreset ?? 'base',
      ].join('\u0000'),
    ).replace('sha256:', '');
    const clip = path.join(clipDir, `${key}.mp4`);
    clips.push(clip);
    if (!force && (await exists(clip))) {
      reused += 1;
      continue;
    }

    const compDir = path.join(compRoot, key);
    await ensureDir(path.join(compDir, 'vendor'));
    await fs.copyFile(GSAP_SRC, path.join(compDir, 'vendor', 'gsap.min.js'));
    await writeText(path.join(compDir, 'kit.css'), css);
    await writeText(path.join(compDir, 'index.html'), sceneHtml);
    await writeJson(path.join(compDir, 'hyperframes.json'), {
      $schema: 'https://hyperframes.heygen.com/schema/hyperframes.json',
      paths: { components: 'components', assets: 'assets' },
    });
    await writeJson(path.join(compDir, 'meta.json'), {
      id: `${project.slug}-${timing.scene.id}`,
      name: `${project.slug}-${timing.scene.id}`,
      createdAt: '1970-01-01T00:00:00.000Z',
    });
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await renderComposition(compDir, clip, quality, project.fps, false, 1, resolutionPreset);
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        await fs.rm(clip, { force: true }).catch(() => {});
        if (attempt === 0) {
          console.warn(`[build] scene ${timing.scene.id} render failed, retrying…`);
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    }
    if (lastError) throw lastError;
    // Windows may keep a handle on Chrome's state briefly; cleanup is best-effort.
    await fs.rm(compDir, { recursive: true, force: true }).catch(() => {});
    rendered += 1;
    console.log(
      `[build] scene ${timing.scene.id} rendered (${timing.duration.toFixed(1)}s)`,
    );
  }

  return { clips, rendered, reused };
}
async function reviseBlockedScenes(args: {
  pdir: string;
  allScenes: StoryboardScene[];
  storyboard: { scenes: StoryboardScene[] };
  visual: VisualReport;
  cfg: LlmConfig;
  kit: LoadedKit;
}): Promise<{ changed: number; ids: string[] }> {
  const { pdir, allScenes, storyboard, visual, cfg, kit } = args;
  const assets = await loadComponentAssets(kit);
  const client = new LlmClient(cfg);
  const pricing = await loadPricing(cfg);
  const seen = new Set<string>();
  const ids: string[] = [];

  for (const issue of visual.issues) {
    if (issue.severity !== 'block' || !issue.sceneId || seen.has(issue.sceneId)) continue;
    if (ids.length >= 2) break;
    const scene = allScenes.find((s) => s.id === issue.sceneId);
    if (!scene || scene.component === 'brand') continue;
    try {
      const out = await reviseSceneProps(
        client,
        cfg.models.coder,
        scene,
        issue.message,
        assets.schema,
      );
      const nextProps = { ...out.props };
      scene.props = nextProps;
      const target = storyboard.scenes.find((s) => s.id === scene.id);
      if (target) target.props = nextProps;
      await appendUsage(pdir, {
        at: new Date().toISOString(),
        purpose: 'qa-revise',
        model: cfg.models.coder,
        protocol: out.result.protocol,
        input: out.result.usage.input,
        output: out.result.usage.output,
        costUsd: costFor(
          pricing,
          cfg,
          cfg.models.coder,
          out.result.usage.input,
          out.result.usage.output,
        ),
        latencyMs: out.result.latencyMs,
      });
      seen.add(issue.sceneId);
      ids.push(issue.sceneId);
    } catch (err) {
      console.warn(
        `[qa] 场景 ${issue.sceneId} 自动重写失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return { changed: ids.length, ids };
}

export async function build(
  slug: string,
  opts: { force?: boolean; quality?: string; visual?: boolean; compliance?: boolean; safeZone?: boolean } = {},
): Promise<BuildResult> {
  const pdir = projectDir(slug);
  const projectPath = path.join(pdir, 'project.json');
  if (!(await exists(projectPath))) throw new Error(`project not found: ${projectPath}`);
  const project = await readJson<Project>(projectPath);
  const kit = await loadKit(project.kit.id);
  const aspectRatio = project.aspectRatio ?? '16:9';
  const captionExempt = captionSafeZoneExempt(kit.tokens, aspectRatio);

  const brandCfg = project.brand?.enabled === false ? null : await loadBrand();
  const logoAbs = brandCfg ? await brandLogoPath(brandCfg) : null;
  const logoRel = logoAbs ? `assets/logo${path.extname(logoAbs)}` : null;
  const brandRender: BrandRender | null = brandCfg ? { brand: brandCfg, logoRel } : null;

  const storyboardRaw = await readText(path.join(pdir, 'storyboard.json'));
  const storyboard = JSON.parse(storyboardRaw) as { schemaVersion: number; scenes: StoryboardScene[] };
  const scriptRaw = await readText(path.join(pdir, 'script.json'));
  const allScenes = injectBrandScenes(storyboard.scenes, brandCfg);

  const lead = brandCfg?.intro.enabled ? brandCfg.intro.durationS : 0;
  const tail = brandCfg?.outro.enabled ? brandCfg.outro.durationS : 0;

  const audioConfigHash = sha256(
    [
      scriptRaw,
      String(lead),
      String(tail),
      project.audio.voice,
      project.audio.rate,
      String(project.audio.bpm ?? 90),
    ].join('|'),
  );
  const metaPath = path.join(pdir, 'audio', 'audio_meta.json');
  let needsAudio = opts.force || !(await exists(metaPath));
  if (!needsAudio) {
    try {
      const prev = JSON.parse(await readText(metaPath)) as AudioMeta;
      if (prev.configHash !== audioConfigHash) needsAudio = true;
    } catch {
      needsAudio = true;
    }
  }
  if (needsAudio) {
    await ensureAudio(pdir, project.fps, project.audio.bpm ?? 90, lead, tail, audioConfigHash);
  }
  const audioRaw = await readText(metaPath);
  const audio = JSON.parse(audioRaw) as AudioMeta;
  const durationDeltaPct =
    ((audio.durationS - project.targetDurationS) / project.targetDurationS) * 100;
  if (Math.abs(durationDeltaPct) > 10) {
    console.warn(
      `[build] 成片时长 ${audio.durationS.toFixed(2)}s，与目标 ${project.targetDurationS}s 偏差 ${durationDeltaPct.toFixed(1)}%`,
    );
  }

  const timings = computeTimings(allScenes, audio);

  const compSrcDir = path.join(kit.dir, 'components');
  const cssRaw = await readText(path.join(compSrcDir, 'components.css'));
  const componentFiles = (await fs.readdir(compSrcDir)).filter((f) => f.endsWith('.html')).sort();
  const componentTexts: Record<string, string> = {};
  for (const f of componentFiles) componentTexts[f] = await readText(path.join(compSrcDir, f));

  const css = tokensToCss(kit.tokens) + '\n\n' + cssRaw + '\n' + BRAND_CSS + '\n' + AIGC_CSS;
  const html = buildHtml(project, audio, timings, componentTexts, brandRender, captionExempt);

  const compDir = path.join(pdir, 'compositions');
  await ensureDir(path.join(compDir, 'vendor'));
  await fs.copyFile(GSAP_SRC, path.join(compDir, 'vendor', 'gsap.min.js'));
  if (logoAbs && logoRel) {
    await ensureDir(path.dirname(path.join(compDir, logoRel)));
    await fs.copyFile(logoAbs, path.join(compDir, logoRel));
  }
  await writeText(path.join(compDir, 'kit.css'), css);
  await writeText(path.join(compDir, 'index.html'), html);
  await writeJson(path.join(compDir, 'hyperframes.json'), {
    $schema: 'https://hyperframes.heygen.com/schema/hyperframes.json',
    paths: { components: 'components', assets: 'assets' },
  });
  await writeJson(path.join(compDir, 'meta.json'), {
    id: slug,
    name: slug,
    createdAt: '1970-01-01T00:00:00.000Z',
  });

  const inputHash = sha256(
    [
      'm2.5',
      kit.tokensRaw,
      css,
      componentFiles.map((f) => f + '\u0000' + componentTexts[f]).join('\n'),
      storyboardRaw,
      scriptRaw,
      audioRaw,
      html,
      JSON.stringify(brandCfg ?? null),
      String(project.fps),
    ].join('\u0000'),
  );

  const reportPath = path.join(pdir, 'reports', 'build.json');
  const outFile = path.join(pdir, 'deliverables', 'video.mp4');
  if (!opts.force && (await exists(reportPath)) && (await exists(outFile))) {
    const prev = await readJson<{ inputHash?: string }>(reportPath);
    if (prev.inputHash === inputHash) {
      console.log(`[build] cache hit ${inputHash.slice(0, 18)}… -> ${outFile}`);
      return { cacheHit: true, output: outFile, inputHash, durationS: audio.durationS };
    }
  }

  const rawVideo = path.join(pdir, 'renders', 'raw.mp4');
  const qa = await runCheck(compDir, pdir);
  if (!qa.ok) {
    throw new Error(
      `QA 技术检查失败：${qa.errors} 个错误，详见 reports/qa-technical.json`,
    );
  }
  const aspect = project.aspectRatio ?? '16:9';
  if ((aspect === '9:16' || aspect === '3:4') && opts.safeZone !== false) {
    const overflow = qa.findings.filter((f) => f.code === 'outside_safe_zone');
    if (overflow.length) {
      throw new Error(
        `竖屏安全区检查失败：${overflow.length} 处元素越界（reports/qa-technical.json）；` +
          '如需临时跳过，加 --no-safe-zone',
      );
    }
  }

  const llmCfg = await loadLlmConfig();
  if (llmCfg?.qa.visual && opts.visual !== false) {
    const midpoints = timings.map((t) => t.start + t.duration / 2);
    const labels = timings.map(
      (t, i) => `${t.scene.id} @ ${midpoints[i].toFixed(1)}s`,
    );
    const sceneIds = timings.map((t) => t.scene.id);
    let visual = await runVisualQa({
      compDir,
      projectDir: pdir,
      cfg: llmCfg,
      times: midpoints,
      labels,
      sceneIds,
    });

    if (visual && !visual.ok && llmCfg.qa.autoRetry) {
      const revised = await reviseBlockedScenes({
        pdir,
        allScenes,
        storyboard,
        visual,
        cfg: llmCfg,
        kit,
      });
      if (revised.changed > 0) {
        await writeJson(path.join(pdir, 'storyboard.json'), storyboard);
        const repairedHtml = buildHtml(
          project,
          audio,
          timings,
          componentTexts,
          brandRender,
          captionExempt,
        );
        await writeText(path.join(compDir, 'index.html'), repairedHtml);
        const recheck = await runCheck(compDir, pdir);
        if (!recheck.ok) {
          throw new Error(`重写后 QA 未通过：${recheck.errors} 个错误`);
        }
        visual = await runVisualQa({
          compDir,
          projectDir: pdir,
          cfg: llmCfg,
          times: midpoints,
          labels,
          sceneIds,
        });
        console.log(`[qa] 自动重写 ${revised.changed} 个场景（${revised.ids.join(', ')}）`);
      }
    }

    if (visual?.error) console.warn(`[qa] 视觉检查未完成：${visual.error}`);
    if (visual && !visual.ok) {
      const blocked = visual.issues.filter((i) => i.severity === 'block').length;
      if (llmCfg.qa.blockOnVisual) {
        throw new Error(`视觉 QA 阻断：${blocked} 项，详见 reports/qa-visual.json`);
      }
      console.warn(
        `[qa] 视觉检查有 ${blocked} 项阻断级问题（未拦截，见 reports/qa-visual.json）`,
      );
    }
  }
  const targetResolution = (project.resolution ?? '1080p') as Resolution;
  const preset = renderPreset(project.aspectRatio ?? '16:9', targetResolution);
  if (targetResolution !== '1080p' && !preset) {
    console.warn(
      `[build] ${project.aspectRatio ?? '16:9'} 不支持 ${targetResolution}，按 1080p 输出`,
    );
  }
  const scenes = await renderSceneClips(
    pdir,
    project,
    audio,
    timings,
    componentTexts,
    css,
    kit.tokensRaw,
    opts.quality ?? 'looks',
    Boolean(opts.force),
    brandRender,
    targetResolution === '1080p' ? null : preset,
    captionExempt,
  );
  const expected = timings.reduce((s, t) => s + t.duration, 0);
  await concatClips(scenes.clips, rawVideo, expected, project.fps);

  let finalVideo = rawVideo;
  if (needsDownscale(project.aspectRatio ?? '16:9', targetResolution)) {
    const size = outputSize(project.aspectRatio ?? '16:9', targetResolution);
    if (size) {
      const scaled = path.join(pdir, 'renders', 'raw-scaled.mp4');
      await scaleVideo(rawVideo, scaled, size[0], size[1]);
      finalVideo = scaled;
      console.log(`[build] 超采样后降采样到 ${size[0]}×${size[1]}`);
    }
  }
  console.log(`[build] scenes rendered=${scenes.rendered} reused=${scenes.reused}`);

  const bgmPath = path.join(pdir, 'audio', 'bgm.wav');
  const mixPath = path.join(pdir, 'audio', 'mix.wav');
  const voicePath = project.audio.voiceover ? path.join(pdir, 'audio', 'voice_full.wav') : null;
  if (!project.audio.bgm) throw new Error('M0 requires bgm=true');
  const bgmSource = project.audio.bgmFile ? 'file' : 'procedural';
  if (project.audio.bgmFile) {
    if (!(await exists(project.audio.bgmFile))) {
      throw new Error(`BGM 文件不存在：${project.audio.bgmFile}`);
    }
    await buildBgmFromFile(project.audio.bgmFile, audio.durationS + 0.5, bgmPath);
  } else {
    await buildBgm(audio.durationS + 0.5, bgmPath);
  }
  await mixAudio(voicePath, bgmPath, mixPath, project.audio.bgmVolume ?? 0.32);
  await muxVideo(finalVideo, mixPath, outFile);

  const aigcEnabled = project.aigcLabel !== false;
  if (aigcEnabled) {
    try {
      await tagAigc(outFile, AIGC_LABEL_TEXT);
    } catch (err) {
      console.warn(`[build] AIGC 元数据写入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const videoDuration = await probeDuration(outFile);

  const assetRecords: Array<{
    id: string;
    path: string;
    kind: 'image' | 'audio' | 'voice';
    origin: string;
    license: string;
  }> = [];
  if (logoAbs) {
    assetRecords.push({
      id: 'brand-logo',
      path: path.relative(pdir, path.join(compDir, logoRel!)).replace(/\\/g, '/'),
      kind: 'image',
      origin: `brand:${brandCfg?.logo ?? ''}`,
      license: 'internal',
    });
  }
  if (project.audio.bgmFile) {
    assetRecords.push({
      id: 'bgm',
      path: project.audio.bgmFile,
      kind: 'audio',
      origin: 'user-provided',
      license: project.audio.bgmLicense ?? 'user-provided',
    });
  } else {
    assetRecords.push({
      id: 'bgm',
      path: 'audio/bgm.wav',
      kind: 'audio',
      origin: 'procedural',
      license: 'internal',
    });
  }
  assetRecords.push({
    id: 'voice',
    path: 'audio/voice_full.wav',
    kind: 'voice',
    origin: `tts:${audio.voice.provider}:${audio.voice.voice}`,
    license: 'provider-terms',
  });
  const manifest = await recordAssets(pdir, assetRecords);

  let complianceBlocked = false;
  let deliverNote = '';
  if (opts.compliance !== false) {
    try {
      const deliver = await checkDeliveredVideo({
        projectDir: pdir,
        video: outFile,
        durationS: videoDuration,
        cfg: await loadLlmConfig(),
        platform: project.targetPlatform,
      });
      const merged = await mergeCompliance(pdir, deliver);
      complianceBlocked = merged.verdict === 'block';
      deliverNote = `frames=${deliver.frames} findings=${deliver.findings.length} hazards=${deliver.hazards.length}${
        deliver.error ? ` error=${deliver.error}` : ''
      }`;
      console.log(`[compliance] 成片检查 ${merged.verdict} · ${deliverNote}`);
      if (complianceBlocked) {
        console.warn('[compliance] 成片存在阻断级问题，详见 reports/compliance-deliver.json');
      }
    } catch (err) {
      deliverNote = `failed: ${err instanceof Error ? err.message : String(err)}`;
      console.warn(`[compliance] 成片检查失败：${deliverNote}`);
    }
  }

  const deliveryPath = path.join(pdir, 'deliverables', 'DELIVERY.md');
  await writeText(
    deliveryPath,
    [
      `# 交付说明 · ${project.slug}`,
      '',
      `- 成片：\`deliverables/video.mp4\``,
      `- 时长：${videoDuration.toFixed(2)}s · ${project.fps}fps · ${project.width}×${project.height}`,
      `- 时长偏差：目标 ${project.targetDurationS}s，实际 ${audio.durationS.toFixed(2)}s（${durationDeltaPct >= 0 ? '+' : ''}${durationDeltaPct.toFixed(1)}%）${Math.abs(durationDeltaPct) > 10 ? ' ⚠️' : ''}`,
      `- 画幅：${project.aspectRatio ?? '16:9'} · 输出 ${project.resolution ?? '1080p'} · 风格：\`${project.kit.id}@${project.kit.version}\``,
      `- 品牌：片头 ${brandCfg?.intro.enabled ? '开' : '关'} / 片尾 ${
        brandCfg?.outro.enabled ? '开' : '关'
      } / 水印 ${brandCfg?.watermark.enabled ? '开' : '关'}`,
      `- AIGC 标识：${aigcEnabled ? `开启（画面角标 + 元数据「${AIGC_LABEL_TEXT}」）` : '关闭'}`,
      `- 合规：${complianceBlocked ? '**存在阻断项**' : '通过（详见 reports/compliance.json）'}`,
      deliverNote ? `- 成片检查：${deliverNote}` : '',
      '',
      '## 素材与许可',
      '',
      licenseTable(manifest),
      '',
      unverifiedAssets(manifest).length
        ? `> ⚠️ 以下素材许可需人工确认：${unverifiedAssets(manifest).map((a) => a.id).join('、')}`
        : '> 所有素材许可均已记录。',
      '',
    ].join('\n'),
  );

  await writeJson(reportPath, {
    schemaVersion: 1,
    inputHash,
    builtAt: new Date().toISOString(),
    audioDurationS: audio.durationS,
    videoDurationS: Number(videoDuration.toFixed(3)),
    duration: {
      targetS: project.targetDurationS,
      actualS: Number(audio.durationS.toFixed(3)),
      deltaPct: Number(durationDeltaPct.toFixed(1)),
    },
    resolution: project.resolution ?? '1080p',
    frames: Math.round(audio.durationS * project.fps),
    quality: opts.quality ?? 'looks',
    cacheHit: false,
    llmCalls: 0,
    bgm: bgmSource,
    brand: {
      intro: Boolean(brandCfg?.intro.enabled),
      outro: Boolean(brandCfg?.outro.enabled),
      watermark: Boolean(brandCfg?.watermark.enabled && logoRel),
    },
    scenes: { rendered: scenes.rendered, reused: scenes.reused },
    aigc: aigcEnabled,
    compliance: {
      blocked: complianceBlocked,
      frameCheck: deliverNote || null,
    },
  });

  return {
    cacheHit: false,
    output: outFile,
    inputHash,
    durationS: videoDuration,
    complianceBlocked,
  };
}

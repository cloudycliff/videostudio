import { promises as fs } from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { kitDir } from '../lib/paths.js';
import { readText, exists } from '../lib/fsx.js';

export interface KitMeta {
  id: string;
  name: string;
  version: string;
  engine: string;
  tier: 'curated' | 'imported';
  genres: string[];
  aspectRatios: string[];
  audioModes: string[];
  languages: string[];
  keywords?: string[];
  bestFor?: string;
  avoidFor?: string;
  fonts?: string[];
  provenance?: { origin?: string; license?: string };
  assets?: Record<string, string>;
  preview?: string;
}

export interface CanvasProfile {
  width: number;
  height: number;
  padX: number;
  padTop: number;
  padBottom: number;
  /** Optional asymmetric right padding (platform action rails). */
  padRight?: number;
  captionMaxWidth: number;
  safeAreaPct: { top: number; bottom: number; left: number; right: number };
  /** Optional per-aspect override for the caption's distance from the bottom. */
  captionBottomPct?: number;
  typeScale?: Record<string, number>;
}

export interface Tokens {
  schemaVersion: number;
  kitId: string;
  version: string;
  engine: string;
  canvas: {
    aspectRatios: string[];
    safeAreaPct: { top: number; bottom: number; left: number; right: number };
    profiles?: Record<string, CanvasProfile>;
  };
  color: Record<string, string>;
  type: {
    families: Record<string, string>;
    scalePx: Record<string, number>;
    lineHeight: Record<string, number>;
    letterSpacingEm: Record<string, number>;
  };
  spacePx: number[];
  radiusPx: Record<string, number>;
  shadow: Record<string, string>;
  motion: {
    easing: Record<string, string>;
    durationsMs: Record<string, number>;
    staggerMs: number;
  };
  caption: {
    skin: string;
    maxCharsPerLine: Record<string, number>;
    maxLines: number;
    position: string;
    safeBottomPct: number;
    background: string;
  };
}

export interface LoadedKit {
  dir: string;
  meta: KitMeta;
  tokens: Tokens;
  tokensRaw: string;
}

export async function loadKit(id: string): Promise<LoadedKit> {
  const dir = kitDir(id);
  const metaPath = path.join(dir, 'kit.yaml');
  const tokensPath = path.join(dir, 'tokens.json');
  if (!(await exists(metaPath))) throw new Error(`kit not found: ${id} (${metaPath})`);
  const meta = YAML.parse(await readText(metaPath)) as KitMeta;
  const tokensRaw = await readText(tokensPath);
  const tokens = JSON.parse(tokensRaw) as Tokens;
  return { dir, meta, tokens, tokensRaw };
}

function camel(s: string): string {
  return s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

const GENERIC_FAMILIES = new Set([
  'sans-serif',
  'serif',
  'monospace',
  'system-ui',
  'cursive',
  'fantasy',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
]);

function fontFaceCss(t: Tokens): string[] {
  const names = new Set<string>();
  for (const stack of Object.values(t.type.families)) {
    for (const part of stack.split(',')) {
      const name = part.trim().replace(/^['"]|['"]$/g, '');
      if (!name || GENERIC_FAMILIES.has(name.toLowerCase())) continue;
      names.add(name);
    }
  }
  return [...names].map(
    (name) =>
      `@font-face { font-family: "${name}"; src: local("${name}"); font-display: block; }`,
  );
}

/** Captions may sit in the lower third only when the profile configured it. */
export function captionSafeZoneExempt(t: Tokens, aspectRatio: string): boolean {
  return t.canvas.profiles?.[aspectRatio]?.captionBottomPct !== undefined;
}

export function tokensToCss(t: Tokens): string {
  const lines: string[] = [...fontFaceCss(t), ':root {'];
  for (const [k, v] of Object.entries(t.color)) lines.push(`  --color-${camel(k)}: ${v};`);
  for (const [k, v] of Object.entries(t.type.families)) lines.push(`  --font-${camel(k)}: ${v};`);
  for (const [k, v] of Object.entries(t.type.scalePx)) lines.push(`  --fs-${camel(k)}: ${v}px;`);
  for (const [k, v] of Object.entries(t.type.lineHeight)) lines.push(`  --lh-${camel(k)}: ${v};`);
  for (const [k, v] of Object.entries(t.type.letterSpacingEm)) lines.push(`  --ls-${camel(k)}: ${v}em;`);
  for (const v of t.spacePx) lines.push(`  --space-${v}: ${v}px;`);
  for (const [k, v] of Object.entries(t.radiusPx)) lines.push(`  --radius-${camel(k)}: ${v}px;`);
  for (const [k, v] of Object.entries(t.shadow)) lines.push(`  --shadow-${camel(k)}: ${v};`);
  lines.push(`  --safe-top: ${t.canvas.safeAreaPct.top}%;`);
  lines.push(`  --safe-bottom: ${t.canvas.safeAreaPct.bottom}%;`);
  lines.push(`  --safe-left: ${t.canvas.safeAreaPct.left}%;`);
  lines.push(`  --safe-right: ${t.canvas.safeAreaPct.right}%;`);
  lines.push(`  --caption-bottom: ${t.caption.safeBottomPct}%;`);
  lines.push(`  --caption-max-lines: ${t.caption.maxLines};`);
  lines.push('}');

  const profiles = t.canvas.profiles ?? {};
  for (const [aspect, p] of Object.entries(profiles)) {
    lines.push('');
    lines.push(`/* canvas profile ${aspect} */`);
    lines.push(`[data-aspect="${aspect}"] {`);
    lines.push(`  --canvas-w: ${p.width}px;`);
    lines.push(`  --canvas-h: ${p.height}px;`);
    lines.push(`  --pad-x: ${p.padX}px;`);
    lines.push(`  --pad-top: ${p.padTop}px;`);
    lines.push(`  --pad-bottom: ${p.padBottom}px;`);
    if (p.padRight !== undefined) lines.push(`  --pad-right: ${p.padRight}px;`);
    lines.push(`  --caption-max-w: ${p.captionMaxWidth}px;`);
    lines.push(`  --safe-top: ${p.safeAreaPct.top}%;`);
    lines.push(`  --safe-bottom: ${p.safeAreaPct.bottom}%;`);
    lines.push(`  --safe-left: ${p.safeAreaPct.left}%;`);
    lines.push(`  --safe-right: ${p.safeAreaPct.right}%;`);
    if (p.captionBottomPct !== undefined) {
      lines.push(`  --caption-bottom: ${p.captionBottomPct}%;`);
    }
    for (const [k, v] of Object.entries(p.typeScale ?? {})) {
      const base = t.type.scalePx[k];
      if (base) lines.push(`  --fs-${camel(k)}: ${Math.round(base * v)}px;`);
    }
    lines.push('}');
  }

  return lines.join('\n');
}

export interface LintIssue {
  file: string;
  line: number;
  rule: string;
  message: string;
}

const BANNED_PATTERNS: Array<{ rule: string; re: RegExp; message: string }> = [
  { rule: 'no-raw-color', re: /#[0-9a-fA-F]{3,8}\b/g, message: '组件中禁止裸色值，请使用 var(--color-*)' },
  { rule: 'no-rgb', re: /\brgba?\(/g, message: '组件中禁止 rgba()，请使用 tokens 中的颜色' },
  { rule: 'no-hsl', re: /\bhsla?\(/g, message: '组件中禁止 hsl()，请使用 tokens 中的颜色' },
  { rule: 'no-font-size-literal', re: /font-size\s*:\s*\d/g, message: '禁止字号字面量，请使用 var(--fs-*)' },
  { rule: 'no-random', re: /\bMath\.random\s*\(/g, message: '禁止 Math.random()，动画必须确定性' },
  { rule: 'no-wallclock', re: /\b(Date\.now|performance\.now)\s*\(/g, message: '禁止墙钟时间，HyperFrames 使用虚拟时钟' },
  { rule: 'no-network', re: /\b(fetch|XMLHttpRequest)\s*\(/g, message: '渲染期禁止网络请求' },
];

async function walkFiles(dir: string, acc: string[] = []): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walkFiles(p, acc);
    else acc.push(p);
  }
  return acc;
}

export async function lintKit(id: string): Promise<LintIssue[]> {  const kit = await loadKit(id);
  const issues: LintIssue[] = [];

  const requiredColors = ['bg', 'surface', 'text', 'text-muted', 'accent'];
  for (const c of requiredColors) {
    if (!kit.tokens.color?.[c]) {
      issues.push({ file: 'tokens.json', line: 0, rule: 'missing-token', message: `缺少颜色 ${c}` });
    }
  }
  for (const c of ['display', 'body']) {
    if (!kit.tokens.type?.families?.[c]) {
      issues.push({ file: 'tokens.json', line: 0, rule: 'missing-token', message: `缺少字体 ${c}` });
    }
  }
  if (!kit.tokens.caption?.maxCharsPerLine?.zh) {
    issues.push({ file: 'tokens.json', line: 0, rule: 'missing-token', message: '缺少 caption.maxCharsPerLine.zh' });
  }

  const compDir = path.join(kit.dir, 'components');
  const files = (await exists(compDir)) ? await walkFiles(compDir) : [];
  for (const file of files) {
    if (!/\.(html|css|js)$/.test(file)) continue;
    const text = await readText(file);
    text.split(/\r?\n/).forEach((lineText, i) => {
      for (const p of BANNED_PATTERNS) {
        p.re.lastIndex = 0;
        if (p.re.test(lineText)) {
          issues.push({ file: path.relative(kit.dir, file), line: i + 1, rule: p.rule, message: p.message });
        }
      }
    });
  }
  return issues;
}

export interface ComponentAssets {
  css: string;
  files: string[];
  texts: Record<string, string>;
  schema: Record<string, { description?: string; props: Record<string, string> }>;
}

export async function loadComponentAssets(kit: LoadedKit): Promise<ComponentAssets> {
  const dir = path.join(kit.dir, 'components');
  const cssRaw = await readText(path.join(dir, 'components.css'));
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.html')).sort();
  const texts: Record<string, string> = {};
  for (const f of files) texts[f] = await readText(path.join(dir, f));
  const schemaPath = path.join(dir, 'schema.json');
  const schema = (await exists(schemaPath))
    ? (JSON.parse(await readText(schemaPath)) as ComponentAssets['schema'])
    : {};
  return { css: tokensToCss(kit.tokens) + '\n\n' + cssRaw, files, texts, schema };
}

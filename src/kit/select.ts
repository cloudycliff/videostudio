import { promises as fs } from 'node:fs';
import { KITS_DIR } from '../lib/paths.js';
import { loadKit, type LoadedKit } from './load.js';

export interface SelectOptions {
  kitId?: string;
  topic: string;
  brief: string;
  aspectRatio?: string;
  language?: string;
  voiceover?: boolean;
}

export interface KitPick {
  kit: LoadedKit;
  score: number;
  reasons: string[];
}

/** Structural words describe the form, not the subject; they should not win a tie. */
const GENERIC_KEYWORDS = new Set([
  '如何', '怎么', '方法', '步骤', '流程', '指南', '教程', '上手', '设置', '清单', '为什么',
]);

export interface ScoreBreakdown {
  score: number;
  topical: number;
}

export function scoreKitDetail(kit: LoadedKit, text: string): ScoreBreakdown {
  let score = 0;
  let topical = 0;
  for (const kw of kit.meta.keywords ?? []) {
    if (!kw || !text.includes(kw)) continue;
    if (GENERIC_KEYWORDS.has(kw)) {
      score += 4;
    } else {
      score += 10;
      topical += 1;
    }
  }
  return { score, topical };
}

export function scoreKit(kit: LoadedKit, text: string): number {
  return scoreKitDetail(kit, text).score;
}

export async function listKits(): Promise<LoadedKit[]> {
  const entries = await fs.readdir(KITS_DIR, { withFileTypes: true });
  const kits: LoadedKit[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      kits.push(await loadKit(entry.name));
    } catch {
      // ignore malformed kit directories
    }
  }
  return kits;
}

export function pickKit(kits: LoadedKit[], opts: SelectOptions): KitPick {
  if (opts.kitId && opts.kitId !== 'auto') {
    const kit = kits.find((k) => k.meta.id === opts.kitId);
    if (!kit) throw new Error(`kit not found: ${opts.kitId}`);
    return { kit, score: 1000, reasons: ['显式指定'] };
  }

  const pool = kits.filter((k) => {
    if (opts.aspectRatio && !k.meta.aspectRatios.includes(opts.aspectRatio)) return false;
    if (opts.language && k.meta.languages?.length) {
      if (!k.meta.languages.includes(opts.language) && !k.meta.languages.includes('bilingual')) {
        return false;
      }
    }
    if (opts.voiceover !== false && k.meta.audioModes?.length) {
      if (!k.meta.audioModes.some((m) => m.includes('voiceover'))) return false;
    }
    return true;
  });
  if (!pool.length) {
    const detail = kits
      .map((k) => `${k.meta.id}[${k.meta.aspectRatios.join('/')}]`)
      .join(', ');
    throw new Error(
      `没有 kit 支持 ${opts.aspectRatio ?? '该画幅'}（现有：${detail}）`,
    );
  }
  const candidates = pool;

  const text = `${opts.topic}\n${opts.brief}`;
  const scored = candidates
    .map((kit) => {
      const reasons: string[] = [];
      let score = 0;
      const detail = scoreKitDetail(kit, text);
      if (detail.score > 0) {
        score += detail.score;
        reasons.push(
          `主题词命中 +${detail.topical * 10}${detail.score - detail.topical * 10 > 0 ? `，结构词 +${detail.score - detail.topical * 10}` : ''}`,
        );
      }
      if (kit.meta.tier === 'curated') score += 2;
      return { kit, score, topical: detail.topical, reasons };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.topical - a.topical ||
        a.kit.meta.id.localeCompare(b.kit.meta.id),
    );

  return scored[0];
}

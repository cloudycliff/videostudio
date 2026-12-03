import path from 'node:path';
import { promises as fs } from 'node:fs';
import { CACHE_DIR } from '../lib/paths.js';
import { ensureDir } from '../lib/fsx.js';
import type { LlmConfig } from './config.js';

export interface ModelPricing {
  modelRatio: number;
  completionRatio: number;
  modelPrice: number;
}

export interface PricingTable {
  fetchedAt: number;
  groupRatio: Record<string, number>;
  models: Record<string, ModelPricing>;
}

const CACHE_PATH = path.join(CACHE_DIR, 'pricing.json');
const TTL_MS = 24 * 3600 * 1000;

export async function loadPricing(
  cfg: LlmConfig,
  opts: { force?: boolean } = {},
): Promise<PricingTable | null> {
  if (cfg.pricing.source === 'manual') return null;

  let cached: PricingTable | null = null;
  try {
    cached = JSON.parse(await fs.readFile(CACHE_PATH, 'utf8')) as PricingTable;
  } catch {
    cached = null;
  }
  if (cached && !opts.force && Date.now() - cached.fetchedAt < TTL_MS) return cached;

  try {
    const origin = new URL(cfg.baseUrl).origin;
    const res = await fetch(`${origin}/api/pricing`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as {
      data?: Array<Record<string, unknown>>;
      group_ratio?: Record<string, number>;
    };
    const models: Record<string, ModelPricing> = {};
    for (const m of json.data ?? []) {
      const name = String(m.model_name ?? '');
      if (!name) continue;
      models[name] = {
        modelRatio: Number(m.model_ratio ?? 0),
        completionRatio: Number(m.completion_ratio ?? 1),
        modelPrice: Number(m.model_price ?? 0),
      };
    }
    const table: PricingTable = {
      fetchedAt: Date.now(),
      groupRatio: json.group_ratio ?? {},
      models,
    };
    await ensureDir(CACHE_DIR);
    await fs.writeFile(CACHE_PATH, JSON.stringify(table), 'utf8');
    return table;
  } catch {
    return cached;
  }
}

/**
 * New API bills quota = (input * modelRatio + output * modelRatio * completionRatio) * groupRatio,
 * with quotaPerUsd quota per USD (500000 by default). Manual per-million overrides win.
 */
export function costFor(
  table: PricingTable | null,
  cfg: LlmConfig,
  model: string,
  input: number,
  output: number,
): number | null {
  const override = cfg.pricing.models[model];
  if (override) {
    return (input / 1_000_000) * override.inputPerMTok + (output / 1_000_000) * override.outputPerMTok;
  }
  if (!table) return null;
  const m = table.models[model];
  if (!m) return null;
  if (m.modelPrice > 0) return m.modelPrice;
  const group = table.groupRatio[cfg.pricing.group] ?? 1;
  const quota = (input * m.modelRatio + output * m.modelRatio * m.completionRatio) * group;
  return quota / cfg.pricing.quotaPerUsd;
}

export function formatUsd(usd: number | null, cfg?: LlmConfig): string {
  if (usd === null) return 'n/a';
  const cny = cfg && cfg.pricing.usdToCny > 0 ? ` (≈¥${(usd * cfg.pricing.usdToCny).toFixed(4)})` : '';
  return `$${usd.toFixed(6)}${cny}`;
}

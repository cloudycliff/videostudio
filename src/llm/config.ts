import path from 'node:path';
import YAML from 'yaml';
import { ROOT } from '../lib/paths.js';
import { exists, readText } from '../lib/fsx.js';

export type LlmProtocol = 'openai' | 'anthropic';

export interface PricingConfig {
  source: 'relay' | 'manual';
  group: string;
  quotaPerUsd: number;
  usdToCny: number;
  models: Record<string, { inputPerMTok: number; outputPerMTok: number }>;
}

export interface QaConfig {
  visual: boolean;
  maxFrames: number;
  blockOnVisual: boolean;
  autoRetry: boolean;
}

export interface LlmConfig {
  protocol: LlmProtocol;
  baseUrl: string;
  apiKey: string;
  models: { planner: string; coder: string; reviewer: string; vision: string };
  request: { timeoutMs: number; maxRetries: number; concurrency: number };
  budget: { tokensPerProject: number };
  pricing: PricingConfig;
  qa: QaConfig;
}

export interface LlmConfigStatus {
  present: boolean;
  configured: boolean;
  protocol?: LlmProtocol;
  baseUrl?: string;
  model?: string;
  reason?: string;
}

export const LLM_CONFIG_PATH = path.join(ROOT, 'config', 'llm.yaml');

function num(v: unknown, fallback: number, min = 0): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

/** Pure parser so the config contract is testable without touching disk. */
export function parseLlmConfig(raw: unknown): LlmConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, any>;
  const protocol: LlmProtocol = r.protocol === 'anthropic' ? 'anthropic' : 'openai';
  const baseUrl = String(r.baseUrl ?? '').trim().replace(/\/+$/, '');
  const apiKey = String(r.apiKey ?? '').trim();
  if (!/^https?:\/\//i.test(baseUrl) || !apiKey) return null;

  const models = (r.models ?? {}) as Record<string, unknown>;
  const planner = String(models.planner ?? '').trim();
  if (!planner) return null;
  const pick = (k: string) => String(models[k] ?? planner).trim() || planner;

  const request = (r.request ?? {}) as Record<string, unknown>;
  const budget = (r.budget ?? {}) as Record<string, unknown>;
  const pricing = (r.pricing ?? {}) as Record<string, unknown>;
  const qa = (r.qa ?? {}) as Record<string, unknown>;
  const pricingModels = (pricing.models ?? {}) as Record<string, Record<string, unknown>>;
  const overrides: PricingConfig['models'] = {};
  for (const [name, v] of Object.entries(pricingModels)) {
    if (v && typeof v === 'object') {
      overrides[name] = {
        inputPerMTok: num(v.inputPerMTok, 0),
        outputPerMTok: num(v.outputPerMTok, 0),
      };
    }
  }

  return {
    protocol,
    baseUrl,
    apiKey,
    models: { planner, coder: pick('coder'), reviewer: pick('reviewer'), vision: pick('vision') },
    request: {
      timeoutMs: num(request.timeoutMs, 180_000, 1_000),
      maxRetries: num(request.maxRetries, 2),
      concurrency: num(request.concurrency, 3, 1),
    },
    budget: { tokensPerProject: num(budget.tokensPerProject, 300_000, 1_000) },
    pricing: {
      source: pricing.source === 'manual' ? 'manual' : 'relay',
      group: String(pricing.group ?? 'personal'),
      quotaPerUsd: num(pricing.quotaPerUsd, 500_000, 1),
      usdToCny: num(pricing.usdToCny, 7.2),
      models: overrides,
    },
    qa: {
      visual: qa.visual !== false,
      maxFrames: num(qa.maxFrames, 4, 1),
      blockOnVisual: qa.blockOnVisual === true,
      autoRetry: qa.autoRetry === true,
    },
  };
}

export function maskKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '***';
  return `${key.slice(0, 3)}…${key.slice(-2)}`;
}

export async function loadLlmConfig(): Promise<LlmConfig | null> {
  if (!(await exists(LLM_CONFIG_PATH))) return null;
  let raw: unknown;
  try {
    raw = YAML.parse(await readText(LLM_CONFIG_PATH));
  } catch {
    return null;
  }
  return parseLlmConfig(raw);
}

export async function llmConfigStatus(): Promise<LlmConfigStatus> {
  if (!(await exists(LLM_CONFIG_PATH))) {
    return {
      present: false,
      configured: false,
      reason: 'config/llm.yaml 不存在（模板见 config/llm.example.yaml）',
    };
  }
  const cfg = await loadLlmConfig();
  if (!cfg) {
    return {
      present: true,
      configured: false,
      reason: 'config/llm.yaml 缺少 apiKey / baseUrl / models.planner',
    };
  }
  return {
    present: true,
    configured: true,
    protocol: cfg.protocol,
    baseUrl: cfg.baseUrl,
    model: cfg.models.planner,
  };
}

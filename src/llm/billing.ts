import type { LlmConfig } from './config.js';

export interface Billing {
  softLimitUsd: number;
  hardLimitUsd: number;
  usedUsd: number;
  windowDays: number;
}

/**
 * The relay mirrors OpenAI's dashboard endpoints:
 *  - /v1/dashboard/billing/subscription -> limits in USD
 *  - /v1/dashboard/billing/usage        -> total_usage in CENTS
 */
export async function fetchBilling(cfg: LlmConfig, windowDays = 30): Promise<Billing> {
  const origin = new URL(cfg.baseUrl).origin;
  const end = new Date();
  const start = new Date(end.getTime() - windowDays * 86_400_000);
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const headers = { authorization: `Bearer ${cfg.apiKey}` };

  const [subRes, useRes] = await Promise.all([
    fetch(`${origin}/v1/dashboard/billing/subscription`, {
      headers,
      signal: AbortSignal.timeout(15_000),
    }),
    fetch(
      `${origin}/v1/dashboard/billing/usage?start_date=${day(start)}&end_date=${day(end)}`,
      { headers, signal: AbortSignal.timeout(15_000) },
    ),
  ]);

  if (!subRes.ok) throw new Error(`billing/subscription HTTP ${subRes.status}`);
  if (!useRes.ok) throw new Error(`billing/usage HTTP ${useRes.status}`);

  const sub = (await subRes.json()) as {
    soft_limit_usd?: number;
    hard_limit_usd?: number;
  };
  const use = (await useRes.json()) as { total_usage?: number };

  return {
    softLimitUsd: Number(sub.soft_limit_usd ?? 0),
    hardLimitUsd: Number(sub.hard_limit_usd ?? 0),
    usedUsd: Number(use.total_usage ?? 0) / 100,
    windowDays,
  };
}

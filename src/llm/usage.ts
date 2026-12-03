import path from 'node:path';
import { promises as fs } from 'node:fs';
import { ensureDir } from '../lib/fsx.js';

export interface UsageEntry {
  at: string;
  purpose: string;
  model: string;
  protocol: string;
  input: number;
  output: number;
  costUsd: number | null;
  latencyMs: number;
}

export interface UsageSummary {
  calls: number;
  input: number;
  output: number;
  costUsd: number;
  byPurpose: Record<string, { calls: number; input: number; output: number; costUsd: number }>;
}

export async function appendUsage(projectDir: string, entry: UsageEntry): Promise<void> {
  const dir = path.join(projectDir, 'reports');
  await ensureDir(dir);
  await fs.appendFile(path.join(dir, 'llm-usage.jsonl'), JSON.stringify(entry) + '\n', 'utf8');
}

export async function readUsage(projectDir: string): Promise<UsageEntry[]> {
  try {
    const text = await fs.readFile(path.join(projectDir, 'reports', 'llm-usage.jsonl'), 'utf8');
    return text
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line) as UsageEntry);
  } catch {
    return [];
  }
}

export function summarize(entries: UsageEntry[]): UsageSummary {
  const summary: UsageSummary = { calls: 0, input: 0, output: 0, costUsd: 0, byPurpose: {} };
  for (const e of entries) {
    summary.calls += 1;
    summary.input += e.input;
    summary.output += e.output;
    summary.costUsd += e.costUsd ?? 0;
    const p = (summary.byPurpose[e.purpose] ??= { calls: 0, input: 0, output: 0, costUsd: 0 });
    p.calls += 1;
    p.input += e.input;
    p.output += e.output;
    p.costUsd += e.costUsd ?? 0;
  }
  return summary;
}

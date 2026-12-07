import path from 'node:path';
import { promises as fs } from 'node:fs';
import { z } from 'zod';
import { ensureDir, readJson, writeJson } from '../lib/fsx.js';
import { run } from '../lib/exec.js';
import type { LlmConfig } from '../llm/config.js';
import { LlmClient } from '../llm/client.js';
import { loadPricing, costFor } from '../llm/pricing.js';
import { appendUsage } from '../llm/usage.js';
import { extractJson } from '../llm/json.js';
import { loadRules, scanText, type Finding, type Severity } from '../compliance/scan.js';

export interface FrameHazard {
  frame: number;
  kind: 'map' | 'trademark' | 'portrait' | 'other';
  detail: string;
  severity: Severity;
}

export interface DeliverReport {
  schemaVersion: 1;
  ok: boolean;
  frames: number;
  texts: string[];
  findings: Finding[];
  hazards: FrameHazard[];
  usage: { input: number; output: number };
  costUsd: number | null;
  error?: string;
}

const FrameSchema = z.object({
  texts: z.array(z.string().max(200)).max(60).default([]),
  hazards: z
    .array(
      z.object({
        kind: z.enum(['map', 'trademark', 'portrait', 'other']),
        detail: z.string().max(200),
      }),
    )
    .max(20)
    .default([]),
});

const PROMPT = [
  '你是视频发布前的合规审查员。查看这一帧画面，做两件事：',
  '1) 逐字抄录画面上出现的所有文字（标题、字幕、图表标签、角标）。看不清就跳过，不要猜测。',
  '2) 判断是否出现：地图轮廓（map）、商标或品牌 logo（trademark）、可识别的真人肖像（portrait）、其他可能违规的画面（other）。',
  '只输出 JSON：{"texts":["..."],"hazards":[{"kind":"map|trademark|portrait|other","detail":"..."}]}',
  '没有风险时 hazards 输出空数组。不要解释。',
].join('\n');

const HAZARD_SEVERITY: Record<FrameHazard['kind'], Severity> = {
  map: 'block',
  trademark: 'warn',
  portrait: 'warn',
  other: 'warn',
};

async function extractFrame(video: string, timeS: number, out: string): Promise<boolean> {
  const res = await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-ss', timeS.toFixed(3),
    '-i', video,
    '-frames:v', '1',
    out,
  ]);
  return res.code === 0;
}

export async function checkDeliveredVideo(opts: {
  projectDir: string;
  video: string;
  durationS: number;
  cfg: LlmConfig | null;
  platform?: string;
  frames?: number;
}): Promise<DeliverReport> {
  const report: DeliverReport = {
    schemaVersion: 1,
    ok: true,
    frames: 0,
    texts: [],
    findings: [],
    hazards: [],
    usage: { input: 0, output: 0 },
    costUsd: null,
  };
  const target = path.join(opts.projectDir, 'reports', 'compliance-deliver.json');

  if (!opts.cfg) {
    report.error = '未配置 LLM，跳过成片文字/图像检查';
    await writeJson(target, report);
    return report;
  }

  const count = Math.max(1, Math.min(opts.frames ?? 4, 8));
  const dir = path.join(opts.projectDir, '.deliver-check');
  await ensureDir(dir);

  const times: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = (opts.durationS * (i + 0.5)) / count;
    times.push(Math.min(opts.durationS - 0.1, Math.max(0.1, t)));
  }

  const { rules, ruleset } = await loadRules(opts.platform ?? 'generic');
  const client = new LlmClient(opts.cfg);
  const pricing = await loadPricing(opts.cfg);

  for (let i = 0; i < times.length; i++) {
    const png = path.join(dir, `frame-${i + 1}.png`);
    if (!(await extractFrame(opts.video, times[i], png))) continue;
    const base64 = (await fs.readFile(png)).toString('base64');
    try {
      const res = await client.chat(
        [
          {
            role: 'user',
            content: [
              { type: 'image', mediaType: 'image/png', base64 },
              { type: 'text', text: PROMPT },
            ],
          },
        ],
        { model: opts.cfg.models.vision, maxTokens: 2048, temperature: 0 },
      );
      report.usage.input += res.usage.input;
      report.usage.output += res.usage.output;
      const parsed = FrameSchema.parse(extractJson(res.text));
      report.frames += 1;
      report.texts.push(...parsed.texts);
      for (const hazard of parsed.hazards) {
        report.hazards.push({
          frame: i + 1,
          kind: hazard.kind,
          detail: hazard.detail,
          severity: HAZARD_SEVERITY[hazard.kind],
        });
      }
      for (const text of parsed.texts) {
        report.findings.push(...scanText(text, 'script', `frame-${i + 1}`, rules));
      }
    } catch (err) {
      report.error = err instanceof Error ? err.message.slice(0, 300) : String(err);
    }
  }

  report.costUsd = costFor(pricing, opts.cfg, opts.cfg.models.vision, report.usage.input, report.usage.output);
  if (report.usage.input || report.usage.output) {
    await appendUsage(opts.projectDir, {
      at: new Date().toISOString(),
      purpose: 'qa-deliver',
      model: opts.cfg.models.vision,
      protocol: 'client',
      input: report.usage.input,
      output: report.usage.output,
      costUsd: report.costUsd,
      latencyMs: 0,
    });
  }

  const blocked =
    report.hazards.some((h) => h.severity === 'block') ||
    report.findings.some((f) => f.severity === 'block');
  report.ok = !blocked;

  await writeJson(target, { ...report, ruleset });
  return report;
}

/** Merge deliver-stage results into the plan compliance report. */
export async function mergeCompliance(
  projectDir: string,
  deliver: DeliverReport,
): Promise<{ verdict: 'pass' | 'warn' | 'block'; findings: number }> {
  const file = path.join(projectDir, 'reports', 'compliance.json');
  let report: {
    schemaVersion: 1;
    ruleset: string;
    verdict: 'pass' | 'warn' | 'block';
    findings: Finding[];
  };
  try {
    report = await readJson(file);
  } catch {
    report = { schemaVersion: 1, ruleset: 'cn-generic', verdict: 'pass', findings: [] };
  }

  const merged = [...report.findings, ...deliver.findings];
  let verdict: 'pass' | 'warn' | 'block' = merged.some((f) => f.severity === 'block')
    ? 'block'
    : merged.some((f) => f.severity === 'warn')
      ? 'warn'
      : 'pass';
  if (deliver.hazards.some((h) => h.severity === 'block')) verdict = 'block';

  await writeJson(file, { ...report, verdict, findings: merged });
  return { verdict, findings: merged.length };
}

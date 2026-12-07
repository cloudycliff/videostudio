import path from 'node:path';
import { promises as fs } from 'node:fs';
import { z } from 'zod';
import { ensureDir, writeJson } from '../lib/fsx.js';
import { run, runOrThrow } from '../lib/exec.js';
import { HF_BIN } from '../lib/paths.js';
import type { LlmConfig } from '../llm/config.js';
import { LlmClient } from '../llm/client.js';
import type { ChatResult } from '../llm/client.js';
import { loadPricing, costFor } from '../llm/pricing.js';
import { appendUsage } from '../llm/usage.js';
import { extractJson } from '../llm/json.js';

export interface VisualIssue {
  frame: number;
  sceneId?: string;
  severity: 'block' | 'warn';
  category: string;
  message: string;
}

export interface VisualReport {
  schemaVersion: 1;
  ok: boolean;
  model: string;
  frames: number;
  sheets: number;
  issues: VisualIssue[];
  usage: { input: number; output: number };
  costUsd: number | null;
  error?: string;
}

const IssuesSchema = z.object({
  issues: z
    .array(
      z.object({
        frame: z.number().int().min(1).max(32),
        severity: z.enum(['block', 'warn']),
        category: z.string().max(40),
        message: z.string().min(1).max(300),
      }),
    )
    .max(30),
});

async function tile(files: string[], out: string): Promise<void> {
  const group = [...files];
  while (group.length < 4) group.push(group[group.length - 1]);
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  for (const f of group) args.push('-i', f);
  args.push(
    '-filter_complex',
    '[0:v]scale=784:441[a];[1:v]scale=784:441[b];[2:v]scale=784:441[c];[3:v]scale=784:441[d];[a][b]hstack[top];[c][d]hstack[bottom];[top][bottom]vstack',
    '-frames:v',
    '1',
    out,
  );
  await runOrThrow('ffmpeg', args);
}

function promptFor(labels: string[], sheets: number): string {
  const maps = Array.from({ length: sheets }, (_, i) => {
    const n = i * 4 + 1;
    return `第 ${i + 1} 张：左上 #${n}、右上 #${n + 1}、左下 #${n + 2}、右下 #${n + 3}`;
  }).join('\n');
  return [
    `你是视频质检员。下面是 ${sheets} 张 2×2 关键帧拼图，共 ${labels.length} 帧。`,
    '',
    maps,
    '',
    '帧对应：',
    labels.map((l, i) => `- #${i + 1} ${l}`).join('\n'),
    '',
    '检查这些语义问题：构图失衡、元素重叠或遮挡、语义错位（画面与台词/主题不符）、动效残留、与风格不符、字幕遮挡主体。',
    '不要检查文字溢出或错行（DOM 检查已覆盖），不要读字幕内容。',
    '只输出 JSON：{"issues":[{"frame":1,"severity":"block|warn","category":"layout|semantic|style|readability","message":"..."}]}',
    '没有发现问题就输出 {"issues":[]}。',
    '输出要求：issues 最多 5 条；每条 message 不超过 60 个汉字，只给结论，不解释推理过程。',
  ].join('\n');
}

export async function runVisualQa(opts: {
  compDir: string;
  projectDir: string;
  cfg: LlmConfig;
  times: number[];
  labels: string[];
  sceneIds?: string[];
}): Promise<VisualReport | null> {
  const { cfg } = opts;
  if (!cfg.qa.visual) return null;

  const times = opts.times.slice(0, cfg.qa.maxFrames);
  const labels = opts.labels.slice(0, cfg.qa.maxFrames);
  if (!times.length) return null;

  const base: VisualReport = {
    schemaVersion: 1,
    ok: true,
    model: cfg.models.vision,
    frames: times.length,
    sheets: 0,
    issues: [],
    usage: { input: 0, output: 0 },
    costUsd: null,
  };

  const snapDir = path.join(opts.projectDir, '.visual-qa');
  await fs.rm(snapDir, { recursive: true, force: true });
  await ensureDir(snapDir);

  const snap = await run(
    process.execPath,
    [
      HF_BIN,
      'snapshot',
      opts.compDir,
      '--at',
      times.map((t) => t.toFixed(3)).join(','),
      '-o',
      snapDir,
      '--no-end',
    ],
    { cwd: opts.compDir },
  );
  if (snap.code !== 0) {
    base.error = `snapshot failed: ${snap.stderr.slice(-300)}`;
    await writeJson(path.join(opts.projectDir, 'reports', 'qa-visual.json'), base);
    return base;
  }

  const pngs = (await fs.readdir(snapDir))
    .filter((f) => f.endsWith('.png'))
    .sort()
    .map((f) => path.join(snapDir, f));
  if (!pngs.length) {
    base.error = 'no frames captured';
    await writeJson(path.join(opts.projectDir, 'reports', 'qa-visual.json'), base);
    return base;
  }

  const sheets: string[] = [];
  for (let i = 0; i < pngs.length; i += 4) {
    const out = path.join(snapDir, `sheet-${sheets.length + 1}.jpg`);
    await tile(pngs.slice(i, i + 4), out);
    sheets.push(out);
  }
  base.sheets = sheets.length;

  const images = await Promise.all(
    sheets.map(async (file) => ({
      type: 'image' as const,
      mediaType: 'image/jpeg',
      base64: (await fs.readFile(file)).toString('base64'),
    })),
  );

  let res: ChatResult | null = null;
  try {
    const client = new LlmClient(cfg);
    res = await client.chat(
      [{ role: 'user', content: [...images, { type: 'text', text: promptFor(labels, sheets.length) }] }],
      { model: cfg.models.vision, maxTokens: 8192, temperature: 0 },
    );
    base.usage = { input: res.usage.input, output: res.usage.output };
    const pricing = await loadPricing(cfg);
    base.costUsd = costFor(pricing, cfg, cfg.models.vision, res.usage.input, res.usage.output);
    await appendUsage(opts.projectDir, {
      at: new Date().toISOString(),
      purpose: 'qa-visual',
      model: cfg.models.vision,
      protocol: res.protocol,
      input: res.usage.input,
      output: res.usage.output,
      costUsd: base.costUsd,
      latencyMs: res.latencyMs,
    });

    const parsed = IssuesSchema.parse(extractJson(res.text));
    base.issues = parsed.issues.map((i) => ({
      ...i,
      sceneId: opts.sceneIds?.[i.frame - 1],
    }));
    base.ok = !parsed.issues.some((i) => i.severity === 'block');
  } catch (err) {
    base.error = err instanceof Error ? err.message.slice(0, 400) : String(err);
    const rawDir = path.join(opts.projectDir, 'reports', 'llm-raw');
    await ensureDir(rawDir);
    await writeJson(path.join(rawDir, `visual-${Date.now()}.json`), {
      error: base.error,
      usage: res?.usage,
      finishReason: res?.finishReason,
      text: res?.text?.slice(0, 4000),
      raw: res?.raw,
    });
  }

  await writeJson(path.join(opts.projectDir, 'reports', 'qa-visual.json'), base);
  return base;
}

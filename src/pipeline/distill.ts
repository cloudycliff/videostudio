import path from 'node:path';
import { promises as fs } from 'node:fs';
import YAML from 'yaml';
import { z } from 'zod';
import { KITS_DIR, CACHE_DIR } from '../lib/paths.js';
import { loadKit, lintKit, type Tokens } from '../kit/load.js';
import { loadLlmConfig } from '../llm/config.js';
import { LlmClient } from '../llm/client.js';
import { extractJson } from '../llm/json.js';
import { writeJson, writeText, ensureDir, exists, readText } from '../lib/fsx.js';

const ProfileSchema = z.object({
  name: z.string().min(1).max(40),
  description: z.string().min(1).max(300),
  colors: z.record(z.string(), z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/)),
  keywords: z.array(z.string().min(1).max(20)).max(20).optional(),
});

export type StyleProfile = z.infer<typeof ProfileSchema>;

export interface DistillOptions {
  image: string;
  id: string;
  base?: string;
  name?: string;
  force?: boolean;
}

export function mergeProfile(tokens: Tokens, profile: StyleProfile, id: string): Tokens {
  const allowed = new Set(Object.keys(tokens.color));
  const color: Record<string, string> = { ...tokens.color };
  for (const [key, value] of Object.entries(profile.colors)) {
    if (allowed.has(key)) color[key] = value;
  }
  return { ...tokens, kitId: id, version: '0.1.0', color };
}

function mimeOf(file: string): string {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
}

const PROMPT = [
  '你是视觉设计助手。分析这张参考图，提取一套可复用于视频的调色板。',
  '只输出 JSON：',
  '{"name":"风格名","description":"一句气质描述","colors":{',
  '"bg":"#......","surface":"#......","surface-alt":"#......","panel":"#......",',
  '"text":"#......","text-muted":"#......","text-dim":"#......",',
  '"accent":"#......","accent-soft":"#......","accent-alt":"#......",',
  '"line":"#......","grid":"#......"},"keywords":["..."]}',
  '规则：颜色一律用 #RRGGBB（panel 可用 #RRGGBBAA）；accent 必须与 bg 有明显对比；',
  '不要照抄图中的文字，不要编造字体；没有把握的颜色按图中主色给出。',
].join('\n');

export async function distill(opts: DistillOptions): Promise<{ dir: string; profile: StyleProfile }> {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(opts.id)) {
    throw new Error(`kit id 只能包含小写字母、数字和连字符：${opts.id}`);
  }
  const base = await loadKit(opts.base ?? 'tech-editorial-dark');
  const dest = path.join(KITS_DIR, opts.id);
  if ((await exists(dest)) && !opts.force) {
    throw new Error(`kit 已存在：${opts.id}（加 --force 覆盖）`);
  }

  const cfg = await loadLlmConfig();
  if (!cfg) throw new Error('LLM 未配置：检查 config/llm.yaml');

  const abs = path.resolve(opts.image);
  const imageData = await fs.readFile(abs);
  const client = new LlmClient(cfg);
  const res = await client.chat(
    [
      {
        role: 'user',
        content: [
          { type: 'image', mediaType: mimeOf(abs), base64: imageData.toString('base64') },
          { type: 'text', text: PROMPT },
        ],
      },
    ],
    { model: cfg.models.vision, maxTokens: 4096, temperature: 0.2 },
  );

  let profile: StyleProfile;
  try {
    profile = ProfileSchema.parse(extractJson(res.text));
  } catch (err) {
    const rawDir = path.join(CACHE_DIR, 'distill-raw');
    await ensureDir(rawDir);
    await writeText(path.join(rawDir, `${opts.id}.txt`), res.text);
    throw new Error(`无法解析风格 JSON：${err instanceof Error ? err.message : String(err)}`);
  }

  await fs.rm(dest, { recursive: true, force: true });
  await fs.cp(base.dir, dest, { recursive: true });
  await fs.rm(path.join(dest, 'preview'), { recursive: true, force: true });

  const tokens = mergeProfile(base.tokens, profile, opts.id);
  await writeJson(path.join(dest, 'tokens.json'), tokens);

  const name = opts.name ?? profile.name;
  const meta = {
    id: opts.id,
    name,
    version: '0.1.0',
    engine: base.meta.engine,
    tier: 'imported',
    genres: base.meta.genres,
    aspectRatios: base.meta.aspectRatios,
    audioModes: base.meta.audioModes,
    languages: base.meta.languages,
    keywords: profile.keywords ?? base.meta.keywords ?? [],
    bestFor: profile.description,
    provenance: { origin: `distill:${path.basename(abs)}`, license: 'internal' },
    assets: base.meta.assets,
    preview: base.meta.preview,
  };
  await writeText(path.join(dest, 'kit.yaml'), YAML.stringify(meta));

  const baseStyle = await readText(path.join(base.dir, 'STYLE.md'));
  const swatches = Object.entries(tokens.color)
    .map(([k, v]) => `- \`${k}\`: ${v}`)
    .join('\n');
  await writeText(
    path.join(dest, 'STYLE.md'),
    [
      `# ${opts.id} · ${name}`,
      '',
      `> 由 \`${path.basename(abs)}\` 蒸馏，基础结构来自 \`${base.meta.id}@${base.meta.version}\`。`,
      '',
      profile.description,
      '',
      '## 调色板',
      '',
      swatches,
      '',
      '---',
      '',
      baseStyle,
    ].join('\n'),
  );

  const issues = await lintKit(opts.id);
  if (issues.length) {
    for (const i of issues) console.log(`[distill] ${i.file}:${i.line} ${i.rule} — ${i.message}`);
    throw new Error(`蒸馏出的 kit 未通过 lint（${issues.length} 项）`);
  }

  console.log(`[distill] ${opts.id} · ${res.usage.input} in / ${res.usage.output} out`);
  return { dir: dest, profile };
}

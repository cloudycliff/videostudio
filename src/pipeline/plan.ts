import path from 'node:path';
import { promises as fs } from 'node:fs';
import { z } from 'zod';
import { projectDir, GSAP_SRC } from '../lib/paths.js';
import { readJson, readText, writeJson, writeText, ensureDir, exists } from '../lib/fsx.js';
import { loadKit, loadComponentAssets, captionSafeZoneExempt, type ComponentAssets, type LoadedKit } from '../kit/load.js';
import { listKits, pickKit } from '../kit/select.js';
import { loadBrand } from '../brand/config.js';
import { loadLlmConfig } from '../llm/config.js';
import type { LlmConfig } from '../llm/config.js';
import { LlmClient } from '../llm/client.js';
import type { ChatResult } from '../llm/client.js';
import { loadPricing, costFor, formatUsd } from '../llm/pricing.js';
import { appendUsage, type UsageEntry } from '../llm/usage.js';
import { extractJson } from '../llm/json.js';
import { estimateContentSeconds, charsBudget } from './duration.js';
import { extractClaims, claimsMarkdown, riskyClaims, type Claims } from './claims.js';
import { buildHtml, type AudioMeta, type Project, type StoryboardScene } from './build.js';
import { scanPlan, type ComplianceReport } from '../compliance/scan.js';
import { snapshotComposition } from './render.js';

interface PlanProject extends Project {
  topic?: string;
  aspectRatio?: string;
  language?: string;
  targetPlatform?: string;
  factCheck?: boolean;
}

const PlanSchema = z.object({
  title: z.string().min(1).max(80),
  outline: z
    .array(z.object({ id: z.string().min(1).max(8), purpose: z.string().min(1).max(80) }))
    .min(3)
    .max(10),
  lines: z
    .array(
      z.object({
        id: z.string().regex(/^L\d{2,}$/),
        text: z.string().min(1).max(40),
        pauseAfterS: z.number().min(0.1).max(1).optional(),
      }),
    )
    .min(3)
    .max(16),
  scenes: z
    .array(
      z.object({
        id: z.string().regex(/^S\d{2,}$/),
        component: z.string().min(1),
        lineIds: z.array(z.string()).min(1).max(3),
        props: z.record(z.string(), z.unknown()),
      }),
    )
    .min(3)
    .max(10),
  rationale: z.string().max(600).optional(),
});

export type PlanOutput = z.infer<typeof PlanSchema>;

const SYSTEM = [
  '你是一位中文短视频导演。根据 brief 与给定的风格 kit，输出一份可直接渲染的解说视频方案。',
  '只输出严格 JSON 对象：不要 Markdown、不要代码块、不要任何解释文字。',
].join('\n');

function semanticCheck(plan: PlanOutput, components: string[]): void {
  const lineIds = new Set<string>();
  for (const l of plan.lines) {
    if (lineIds.has(l.id)) throw new Error(`台词 id 重复：${l.id}`);
    lineIds.add(l.id);
  }
  const covered = new Set<string>();
  const sceneIds = new Set<string>();
  for (const s of plan.scenes) {
    if (sceneIds.has(s.id)) throw new Error(`场景 id 重复：${s.id}`);
    sceneIds.add(s.id);
    if (!components.includes(s.component)) {
      throw new Error(`不支持的组件 ${s.component}，可用：${components.join(', ')}`);
    }
    for (const id of s.lineIds) {
      if (!lineIds.has(id)) throw new Error(`场景 ${s.id} 引用了不存在的台词 ${id}`);
      if (covered.has(id)) throw new Error(`台词 ${id} 被多个场景引用`);
      covered.add(id);
    }
  }
  const missing = plan.lines.filter((l) => !covered.has(l.id)).map((l) => l.id);
  if (missing.length) throw new Error(`台词未被任何场景引用：${missing.join(', ')}`);
}

function buildPrompt(
  project: PlanProject,
  brief: string,
  style: string,
  assets: ComponentAssets,
  contentSeconds = project.targetDurationS,
): string {
  const componentList = Object.keys(assets.schema);
  return [
    '## Brief',
    brief.trim(),
    '',
    '## 制作参数',
    `- 主题：${project.topic ?? '(见 brief)'}`,
    `- 目标时长：${project.targetDurationS} 秒`,
    `- 画幅：${project.aspectRatio ?? '16:9'}`,
    `- 语言：${project.language ?? 'zh'}`,
    `- 口播：是（字幕会逐句出现）`,
    '',
    '## 风格 kit',
    style.slice(0, 2400),
    '',
    '## 可用组件与 props 约束',
    '只能使用以下组件，props 字段必须符合描述：',
    '```json',
    JSON.stringify(assets.schema, null, 2),
    '```',
    `可用组件：${componentList.join(', ')}`,
    '',
    '## 硬性规则',
    `1. 场景 4~8 个，每个场景 1~2 句台词；台词口语化，每句 12~22 个汉字。正文口播约 ${Math.round(contentSeconds)} 秒，总字数控制在 ${Math.round(contentSeconds * 4.5)} 字以内（片头片尾另计）。`,
    '2. 每个 line 必须被且仅被一个 scene 引用；scenes 数组顺序即播放顺序。',
    '3. id 连续：场景 S01、S02…；台词 L01、L02…。',
    '4. 第一个场景用 title 组件做开场，最后一个场景用 title 组件收尾。',
    '5. 每个场景只用 ' + componentList.join(' / ') + ' 中的组件，不得自造字段。',
    '6. 使用 matrix 时必须提供 rows / cols / hot；行列标签要与台词对应、必须是不同维度且不得重复，不得使用旧的 size/hotRow/hotCol。',
    '7. 不出现极限词（最、第一、国家级、100%）、医疗断言、引流话术。',
    '8. title 是整片标题（<= 20 字）。',
    '9. 同一组件最多使用 2 次，相邻场景不得使用同一组件；不同信息形态优先换组件。',
    '',
    '## 输出 JSON 结构',
    '{"title":"...","outline":[{"id":"S01","purpose":"..."}],"lines":[{"id":"L01","text":"...","pauseAfterS":0.3}],"scenes":[{"id":"S01","component":"title","lineIds":["L01"],"props":{...}}],"rationale":"一句话说明风格与结构选择"}',
  ].join('\n');
}

async function generatePlan(
  client: LlmClient,
  model: string,
  prompt: string,
  components: string[],
  rawDir: string,
  onUsage: (res: ChatResult) => Promise<void>,
): Promise<PlanOutput> {
  let lastError = '';
  let lastFinish: string | undefined;
  await ensureDir(rawDir);
  for (let attempt = 0; attempt < 2; attempt++) {
    const hint =
      attempt === 0
        ? ''
        : lastFinish === 'length'
          ? '上一次输出被截断。请把场景压到 5 个以内、每句台词不超过 18 字，去掉冗余 props，只输出 JSON。'
          : `上一次输出不合法：${lastError}\n请只输出修正后的 JSON。`;
    const content = attempt === 0 ? prompt : `${prompt}\n\n${hint}`;
    const res = await client.chat(
      [
        { role: 'system', content: SYSTEM },
        { role: 'user', content },
      ],
      { model, maxTokens: 12288, temperature: 0.5 },
    );
    lastFinish = res.finishReason;
    await writeText(path.join(rawDir, `plan-attempt-${attempt + 1}.txt`), res.text);
    await writeJson(path.join(rawDir, `plan-attempt-${attempt + 1}.meta.json`), {
      finishReason: res.finishReason,
      usage: res.usage,
      chars: res.text.length,
      latencyMs: res.latencyMs,
    });
    await onUsage(res);
    try {
      const plan = PlanSchema.parse(extractJson(res.text));
      semanticCheck(plan, components);
      return plan;
    } catch (err) {
      lastError = `${err instanceof Error ? err.message.slice(0, 600) : String(err)} (finish=${res.finishReason} chars=${res.text.length})`;
    }
  }
  throw new Error(`LLM 未产出合法方案：${lastError}`);
}

const q = (x: number, fps: number): number => Math.round(x * fps) / fps;

const RewriteSchema = z.object({
  lines: z.array(z.object({ id: z.string(), text: z.string().min(1).max(40) })).min(1),
});

async function rewriteBlockedLines(
  client: LlmClient,
  cfg: LlmConfig,
  plan: PlanOutput,
  report: ComplianceReport,
  recordUsage: (res: ChatResult, purpose?: string) => Promise<void>,
): Promise<{ plan: PlanOutput; changed: number }> {
  const ids = new Set(
    report.findings
      .filter((f) => f.severity === 'block' && f.source === 'script')
      .map((f) => f.ref),
  );
  const targets = plan.lines.filter((l) => ids.has(l.id));
  if (!targets.length) return { plan, changed: 0 };

  const hits = report.findings
    .filter((f) => f.severity === 'block' && f.source === 'script' && ids.has(f.ref))
    .map((f) => `- ${f.ref}: 「${f.excerpt}」 命中 ${f.ruleId}（${f.note ?? ''}）`)
    .join('\n');

  const prompt = [
    '以下台词命中合规规则（block），请在不改变原意、长度相近的前提下重写，去掉违规表述。',
    '',
    '命中项：',
    hits,
    '',
    '待改写台词：',
    ...targets.map((l) => `- ${l.id}: ${l.text}`),
    '',
    '要求：',
    '- 每句 12~22 个汉字，保持口语化，陈述事实或机制。',
    '- 只改写列出的 id，不新增、不删除。',
    '- 只输出 JSON：{"lines":[{"id":"L03","text":"..."}]}',
  ].join('\n');

  const res = await client.chat(
    [
      { role: 'system', content: '你是中文文案合规编辑。只输出严格 JSON，不要解释。' },
      { role: 'user', content: prompt },
    ],
    { model: cfg.models.planner, maxTokens: 2048, temperature: 0.2 },
  );
  await recordUsage(res, 'compliance');

  const parsed = RewriteSchema.parse(extractJson(res.text));
  const byId = new Map(parsed.lines.map((l) => [l.id, l.text]));
  let changed = 0;
  const lines = plan.lines.map((l) => {
    const next = byId.get(l.id);
    if (next && next !== l.text) {
      changed += 1;
      return { ...l, text: next };
    }
    return l;
  });
  if (changed < targets.length) {
    throw new Error(`自动改写只覆盖了 ${changed}/${targets.length} 行`);
  }
  return { plan: { ...plan, lines }, changed };
}

function estimate(
  project: PlanProject,
  plan: PlanOutput,
  lead = 0,
  tail = 0,
): { audio: AudioMeta; timings: { scene: StoryboardScene; start: number; duration: number }[] } {
  const fps = project.fps;
  let cursor = lead;
  const lines = plan.lines.map((l) => {
    const duration = Math.max(1.2, [...l.text].length / 4.5);
    const start = q(cursor, fps);
    const end = q(cursor + duration, fps);
    cursor = end + (l.pauseAfterS ?? 0.3);
    return {
      id: l.id,
      text: l.text,
      startS: start,
      endS: end,
      pauseAfterS: l.pauseAfterS ?? 0.3,
      words: [] as { w: string; s: number; e: number }[],
    };
  });
  const durationS = q(cursor + Math.max(0.4, tail), fps);
  const audio: AudioMeta = {
    schemaVersion: 1,
    fps,
    durationS,
    voice: { provider: 'estimate', voice: '', rate: '' },
    lines,
    beats: {
      bpm: project.audio.bpm,
      gridS: 60 / project.audio.bpm,
      downbeats: [],
      source: 'estimate',
    },
  };
  const map = new Map(lines.map((l) => [l.id, l]));
  const timings = plan.scenes.map((scene) => {
    const ls = scene.lineIds.map((id) => map.get(id)!);
    const start = Math.min(...ls.map((l) => l.startS));
    const end = Math.max(...ls.map((l) => l.endS));
    return { scene, start, duration: Math.max(0.8, end - start) };
  });
  for (let i = 0; i < timings.length; i++) {
    const nextStart = i + 1 < timings.length ? timings[i + 1].start : durationS;
    timings[i].duration = Math.max(0.8, nextStart - timings[i].start);
  }
  return { audio, timings };
}

function tableRow(cells: string[]): string {
  return `| ${cells.join(' | ')} |`;
}

async function renderKeyframe(
  pdir: string,
  project: PlanProject,
  assets: ComponentAssets,
  audio: AudioMeta,
  timings: { scene: StoryboardScene; start: number; duration: number }[],
  captionExempt = false,
): Promise<string> {
  const compDir = path.join(pdir, 'preview');
  await ensureDir(path.join(compDir, 'vendor'));
  await fs.copyFile(GSAP_SRC, path.join(compDir, 'vendor', 'gsap.min.js'));
  await writeText(path.join(compDir, 'kit.css'), assets.css);
  await writeText(
    path.join(compDir, 'index.html'),
    buildHtml(project, audio, timings, assets.texts, null, captionExempt),
  );
  await writeJson(path.join(compDir, 'hyperframes.json'), {
    $schema: 'https://hyperframes.heygen.com/schema/hyperframes.json',
    paths: { components: 'components', assets: 'assets' },
  });
  await writeJson(path.join(compDir, 'meta.json'), {
    id: `${project.slug}-preview`,
    name: `${project.slug}-preview`,
    createdAt: '1970-01-01T00:00:00.000Z',
  });

  const at = timings[0].start + Math.min(1.2, timings[0].duration / 2);
  const png = await snapshotComposition(compDir, at, path.join(pdir, '.snapshot'));
  const out = path.join(pdir, 'boards', 'keyframe-01.png');
  await ensureDir(path.dirname(out));
  await fs.copyFile(png, out);
  return out;
}

export interface PlanResult {
  code: number;
  state: string;
  verdict: ComplianceReport['verdict'];
  estimatedDurationS: number;
  cardPath: string;
  keyframe: string | null;
}

const TrimSchema = z.object({
  lines: z.array(z.object({ id: z.string(), text: z.string().min(1).max(40) })).min(3),
});

async function trimLinesToBudget(
  client: LlmClient,
  cfg: LlmConfig,
  plan: PlanOutput,
  contentSeconds: number,
  recordUsage: (res: ChatResult, purpose?: string) => Promise<void>,
): Promise<{ plan: PlanOutput; changed: number }> {
  const budget = charsBudget(contentSeconds);
  const current = plan.lines.reduce((n, l) => n + [...l.text].length, 0);
  const prompt = [
    `当前台词共 ${current} 字，目标正文不超过 ${budget} 字（约 ${Math.round(contentSeconds)} 秒）。`,
    '请压缩台词：保留每条 id 与核心意思，删掉修饰和重复；不要新增或删除 id，不要改场景。',
    '只输出 JSON：{"lines":[{"id":"L01","text":"..."}]}',
    '',
    '待压缩台词：',
    ...plan.lines.map((l) => `- ${l.id}: ${l.text}`),
  ].join('\n');

  const res = await client.chat(
    [
      { role: 'system', content: '你是中文口播文案编辑，只输出严格 JSON。' },
      { role: 'user', content: prompt },
    ],
    { model: cfg.models.planner, maxTokens: 4096, temperature: 0.2 },
  );
  await recordUsage(res, 'plan-trim');

  const parsed = TrimSchema.parse(extractJson(res.text));
  const byId = new Map(parsed.lines.map((l) => [l.id, l.text]));
  let changed = 0;
  const lines = plan.lines.map((l) => {
    const next = byId.get(l.id);
    if (next && next !== l.text) {
      changed += 1;
      return { ...l, text: next };
    }
    return l;
  });
  if (changed === 0) throw new Error('压缩输出未改动任何台词');
  return { plan: { ...plan, lines }, changed };
}

export async function planProject(
  slug: string,
  opts: { force?: boolean; reselect?: boolean } = {},
): Promise<PlanResult> {
  const pdir = projectDir(slug);
  const projectPath = path.join(pdir, 'project.json');
  if (!(await exists(projectPath))) throw new Error(`project not found: ${slug}`);
  const project = await readJson<PlanProject>(projectPath);

  if (['APPROVED', 'DELIVERED'].includes(project.state) && !opts.force) {
    throw new Error(`项目已批准/交付，重新规划需要 --force（当前 ${project.state}）`);
  }

  const cfg = await loadLlmConfig();
  if (!cfg) throw new Error('LLM 未配置：检查 config/llm.yaml');

  const brief = await readText(path.join(pdir, 'brief.md'));
  let kit: LoadedKit;
  let kitReason = '显式指定';
  if (opts.reselect || !project.kit?.id || project.kit.id === 'auto') {
    const pick = pickKit(await listKits(), {
      topic: project.topic ?? '',
      brief,
      aspectRatio: project.aspectRatio,
      language: project.language,
      voiceover: project.audio.voiceover,
    });
    kit = pick.kit;
    kitReason = `自动选型：${pick.reasons.join('；') || '默认'}`;
    project.kit = { id: kit.meta.id, version: kit.meta.version };
  } else {
    kit = await loadKit(project.kit.id);
  }
  const assets = await loadComponentAssets(kit);
  const style = await readText(path.join(kit.dir, 'STYLE.md'));
  const client = new LlmClient(cfg);
  const pricing = await loadPricing(cfg);
  const usage: UsageEntry[] = [];
  const recordUsage = async (res: ChatResult, purpose = 'plan'): Promise<void> => {
    const entry: UsageEntry = {
      at: new Date().toISOString(),
      purpose,
      model: cfg.models.planner,
      protocol: res.protocol,
      input: res.usage.input,
      output: res.usage.output,
      costUsd: costFor(pricing, cfg, cfg.models.planner, res.usage.input, res.usage.output),
      latencyMs: res.latencyMs,
    };
    usage.push(entry);
    await appendUsage(pdir, entry);
  };

  const brandCfgEarly = project.brand?.enabled === false ? null : await loadBrand();
  const leadEarly = brandCfgEarly?.intro.enabled ? brandCfgEarly.intro.durationS : 0;
  const tailEarly = brandCfgEarly?.outro.enabled ? brandCfgEarly.outro.durationS : 0;
  const contentSeconds = Math.max(10, project.targetDurationS - leadEarly - tailEarly);

  let plan = await generatePlan(
    client,
    cfg.models.planner,
    buildPrompt(project, brief, style, assets, contentSeconds),
    Object.keys(assets.schema),
    path.join(pdir, 'reports', 'llm-raw'),
    recordUsage,
  );

  let trimmedLines = 0;
  const plannedContentS = estimateContentSeconds(plan.lines);
  if (plannedContentS > contentSeconds * 1.08) {
    try {
      const trimmed = await trimLinesToBudget(client, cfg, plan, contentSeconds, recordUsage);
      plan = trimmed.plan;
      trimmedLines = trimmed.changed;
      console.log(
        `[plan] 时长压缩：${trimmed.changed} 行，预计正文 ${estimateContentSeconds(plan.lines).toFixed(1)}s`,
      );
    } catch (err) {
      console.warn(`[plan] 时长压缩失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  let report = await scanPlan(
    pdir,
    { lines: plan.lines },
    { scenes: plan.scenes },
    project.targetPlatform ?? 'generic',
  );
  let rewritten = 0;
  for (let round = 0; round < 2 && report.verdict === 'block'; round++) {
    const hasScriptBlock = report.findings.some(
      (f) => f.severity === 'block' && f.source === 'script',
    );
    if (!hasScriptBlock) break;
    try {
      const fixed = await rewriteBlockedLines(client, cfg, plan, report, recordUsage);
      if (fixed.changed === 0) break;
      plan = fixed.plan;
      rewritten += fixed.changed;
    } catch (err) {
      console.warn(`[plan] 自动改写失败：${err instanceof Error ? err.message : String(err)}`);
      break;
    }
    report = await scanPlan(
      pdir,
      { lines: plan.lines },
      { scenes: plan.scenes },
      project.targetPlatform ?? 'generic',
    );
  }

  let claims: Claims | null = null;
  if (project.factCheck) {
    try {
      const extracted = await extractClaims(client, cfg.models.planner, plan.lines);
      claims = extracted.claims;
      await recordUsage(extracted.result, 'claims');
      await writeJson(path.join(pdir, 'reports', 'claims.json'), claims);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[plan] 事实性断言提取失败：${message}`);
      await writeJson(path.join(pdir, 'reports', 'claims.json'), { claims: [], error: message });
    }
  }

  const brandCfg = brandCfgEarly;
  const lead = leadEarly;
  const tail = tailEarly;
  const { audio, timings } = estimate(project, plan, lead, tail);

  await ensureDir(path.join(pdir, 'plan'));
  await writeJson(path.join(pdir, 'plan', 'PLAN.json'), { ...plan, estimatedDurationS: audio.durationS });
  await writeJson(path.join(pdir, 'script.json'), {
    schemaVersion: 1,
    lines: plan.lines.map((l) => ({ id: l.id, text: l.text, pauseAfterS: l.pauseAfterS ?? 0.3 })),
  });
  await writeJson(path.join(pdir, 'storyboard.json'), { schemaVersion: 1, scenes: plan.scenes });

  project.approval = null;
  project.state = 'COMPLIANCE_CHECKED';

  let keyframe: string | null = null;
  let keyframeError = '';
  if (report.verdict !== 'block') {
    try {
      keyframe = await renderKeyframe(
        pdir,
        project,
        assets,
        audio,
        timings,
        captionSafeZoneExempt(kit.tokens, project.aspectRatio ?? '16:9'),
      );
    } catch (err) {
      keyframeError = err instanceof Error ? err.message : String(err);
    }
  }

  const findings = report.findings
    .map((f) => `- [${f.severity}] ${f.ruleId}（${f.term}） · ${f.source}:${f.ref} — ${f.excerpt}`)
    .join('\n');

  const totalIn = usage.reduce((s, e) => s + e.input, 0);
  const totalOut = usage.reduce((s, e) => s + e.output, 0);
  const totalCost = usage.reduce((s, e) => s + (e.costUsd ?? 0), 0);
  const hasCost = usage.some((e) => e.costUsd !== null);
  const costText = hasCost ? formatUsd(totalCost, cfg) : 'n/a';
  const overBudget = totalIn + totalOut > cfg.budget.tokensPerProject;
  if (overBudget) {
    console.warn(`[plan] 本次调用 ${totalIn + totalOut} tokens，超过预算 ${cfg.budget.tokensPerProject}`);
  }

  const cards: string[] = [
    `# 计划卡 · ${plan.title}`,
    '',
    `- kit：\`${project.kit.id}@${project.kit.version}\`（${kitReason}）`,
    `- 预计时长：${audio.durationS.toFixed(2)}s（目标 ${project.targetDurationS}s，${(() => {
      const d = ((audio.durationS - project.targetDurationS) / project.targetDurationS) * 100;
      return `${d >= 0 ? '+' : ''}${d.toFixed(1)}%${Math.abs(d) > 10 ? ' · **偏差过大**' : ''}`;
    })()}）`,
    `- 场景：${plan.scenes.length} · 台词：${plan.lines.length} 句`,
    `- 合规：${report.verdict}（${report.findings.length} 条）`,
    `- 合规改写：${rewritten ? `${rewritten} 行` : '未触发'}`,
    `- 时长压缩：${trimmedLines ? `${trimmedLines} 行` : '未触发'}`,
    `- LLM：${usage.length} 次调用 · ${totalIn} in / ${totalOut} out · ${costText}${overBudget ? ' · **超预算**' : ''}`,
    '',
    '## 为什么这样选',
    plan.rationale ?? '（模型未给出说明）',
    '',
    '## 提纲',
    tableRow(['场景', '目的']),
    tableRow(['---', '---']),
    ...plan.outline.map((o) => tableRow([o.id, o.purpose])),
    '',
    '## 台词',
    tableRow(['行', '台词', '起止']),
    tableRow(['---', '---', '---']),
    ...audio.lines.map((l) => tableRow([l.id, l.text, `${l.startS.toFixed(2)}–${l.endS.toFixed(2)}s`])),
    '',
    '## 合规提示',
    findings || '- 无',
    '',
    ...(claims
      ? [
          '## 事实性断言（请确认）',
          '',
          `共 ${claims.claims.length} 条，其中 ${riskyClaims(claims)} 条需要你确认依据。`,
          '',
          claimsMarkdown(claims),
          '',
        ]
      : []),
    '## 定妆帧',
    keyframe ? '![keyframe](../boards/keyframe-01.png)' : `未生成：${keyframeError || '合规阻断'}`,
    '',
    '## 下一步',
    `\`pnpm video approve ${slug}\` → \`pnpm video run ${slug}\``,
    '',
  ];
  const cardPath = path.join(pdir, 'reports', 'plan-card.md');
  await writeText(cardPath, cards.join('\n'));

  if (report.verdict === 'block') {
    project.state = 'BLOCKED';
  } else {
    project.state = 'AWAITING_APPROVAL';
  }
  await writeJson(projectPath, project);

  return {
    code: report.verdict === 'block' ? 4 : 0,
    state: project.state,
    verdict: report.verdict,
    estimatedDurationS: audio.durationS,
    cardPath,
    keyframe,
  };
}

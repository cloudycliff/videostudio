#!/usr/bin/env node
import path from 'node:path';
import { parseArgs } from 'node:util';
import { doctor } from './pipeline/doctor.js';
import { build } from './pipeline/build.js';
import { status } from './pipeline/status.js';
import { initProject } from './pipeline/init.js';
import { planProject } from './pipeline/plan.js';
import { approve } from './pipeline/approve.js';
import { runProject } from './pipeline/run.js';
import { runCheck } from './pipeline/qa.js';
import { openProject, type OpenTarget } from './pipeline/open.js';
import { distill } from './pipeline/distill.js';
import { explore } from './pipeline/explore.js';
import { loadSources, loadLock, syncSource, sourceStatus } from './sources/registry.js';
import { loadRules, scanText, verdictOf } from './compliance/scan.js';
import { lintKit, loadKit } from './kit/load.js';
import { loadLlmConfig, llmConfigStatus } from './llm/config.js';
import { LlmClient } from './llm/client.js';
import { fetchBilling } from './llm/billing.js';
import { readUsage, summarize } from './llm/usage.js';
import { formatUsd } from './llm/pricing.js';
import { readJson, exists } from './lib/fsx.js';
import { projectDir, HF_BIN } from './lib/paths.js';
import { run } from './lib/exec.js';
import { computeTimings } from './pipeline/timings.js';
import { runVisualQa } from './pipeline/visualQa.js';
import type { AudioMeta, StoryboardScene } from './pipeline/build.js';

const USAGE = `
  video <command> [options]

  doctor                    检查环境依赖（node / ffmpeg / edge-tts / hyperframes / chrome）
  llm check [--models]      用 config/llm.yaml 发一次最小请求，验证协议/模型/凭据
  llm billing               查看中转账户额度与近 30 天用量
  cost <slug>               汇总该项目的 LLM 调用次数、token 与费用
  init <slug> --topic "..." 创建项目 [--duration 45] [--aspect 16:9|9:16|1:1|3:4] [--resolution 1080p|1440p|4k] [--style kit-id] [--bgm file] [--platform douyin|xiaohongshu|bilibili] [--fact-check]
  plan <slug> [--force] [--reselect]  生成提纲/台词/分镜/定妆帧/合规自检，进入待批准
  approve <slug>            批准计划（绑定 brief / script / kit 哈希）
  run <slug>                从批准状态跑到成片（无人值守）[--no-visual] [--no-compliance] [--no-safe-zone]
  kit lint <kit-id>         校验一套风格 kit（裸色值、字号字面量、非确定性调用）
  kit show <kit-id>         打印 kit 元数据
  build <slug> [--force]    端到端构建：TTS → 字幕 → 合成 → 渲染 → 混音 → MP4
                [--quality draft|looks|delivery] [--no-visual] [--no-compliance] [--no-safe-zone]
  status <slug>             查看项目状态与产物
  qa <slug> [--visual]      跑 L0 技术检查；加 --visual 再跑 L2 视觉语义
  preview <slug> [--stop]   在 HyperFrames Studio 打开已构建的 composition
  open <slug> [--plan|--board|--video] [--print]  浏览器打开计划卡/对比板/成片
  explore <slug> [--kits a,b,c]  同一场景多 kit 定妆对比板（boards/explore.*）
  compliance <text> [--platform p]  用规则包扫描文案，输出告警与结论
  distill <image> --id <id> 从参考图提取调色板，基于现有 kit 生成新风格
                             [--base tech-editorial-dark] [--name "..."] [--force]
  sources list              查看远程风格源与已锁定的 commit
  sources status            对比本地锁与远端分支 HEAD
  sources sync [id]         按 pin/SHA 拉取并解压到 .cache/sources（--force 重下）

  M0 只有这一条主链路：projects/<slug>/{project.json,script.json,storyboard.json} → deliverables/video.mp4
`;

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      force: { type: 'boolean', default: false },
      quality: { type: 'string', default: 'looks' },
      models: { type: 'boolean', default: false },
      topic: { type: 'string' },
      duration: { type: 'string' },
      resolution: { type: 'string' },
      aspect: { type: 'string' },
      style: { type: 'string' },
      language: { type: 'string' },
      id: { type: 'string' },
      base: { type: 'string' },
      name: { type: 'string' },
      bgm: { type: 'string' },
      kits: { type: 'string' },
      platform: { type: 'string' },
      'fact-check': { type: 'boolean', default: false },
      reselect: { type: 'boolean', default: false },
      stop: { type: 'boolean', default: false },
      'no-visual': { type: 'boolean', default: false },
      'no-compliance': { type: 'boolean', default: false },
      'no-safe-zone': { type: 'boolean', default: false },
      plan: { type: 'boolean', default: false },
      board: { type: 'boolean', default: false },
      video: { type: 'boolean', default: false },
      print: { type: 'boolean', default: false },
      visual: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help || positionals.length === 0) {
    console.log(USAGE);
    return 0;
  }

  const [cmd, sub, arg] = positionals;

  if (cmd === 'doctor') {
    return (await doctor()) ? 0 : 1;
  }

  if (cmd === 'llm') {
    const cfg = await loadLlmConfig();
    if (!cfg) {
      const st = await llmConfigStatus();
      throw new Error(`LLM 未配置：${st.reason ?? 'config/llm.yaml'}`);
    }
    const client = new LlmClient(cfg);
    if (sub === 'models') {
      const ids = await client.listModels();
      for (const id of ids) console.log(id);
      return 0;
    }
    if (sub === 'billing') {
      const b = await fetchBilling(cfg);
      console.log(`  window    last ${b.windowDays} days`);
      console.log(`  used      $${b.usedUsd.toFixed(2)}`);
      console.log(`  limit     $${b.softLimitUsd.toFixed(2)} soft / $${b.hardLimitUsd.toFixed(2)} hard`);
      console.log(`  remaining $${Math.max(0, b.softLimitUsd - b.usedUsd).toFixed(2)}`);
      return 0;
    }
    if (sub !== 'check') throw new Error(`unknown llm subcommand: ${sub ?? '(none)'}`);
    console.log(`  protocol  ${cfg.protocol}`);
    console.log(`  baseUrl   ${cfg.baseUrl}`);
    console.log(`  model     ${cfg.models.planner}`);
    const res = await client.chat(
      [{ role: 'user', content: '请只回复 OK 两个字母，不要解释。' }],
      { maxTokens: 16 },
    );
    console.log(`  reply     ${JSON.stringify(res.text.trim())}`);
    console.log(`  usage     in ${res.usage.input} / out ${res.usage.output}`);
    console.log(`  latency   ${res.latencyMs}ms`);
    if (values.models) {
      const ids = await client.listModels();
      console.log(`  models    ${ids.slice(0, 40).join(', ')}${ids.length > 40 ? ' …' : ''}`);
    }
    return 0;
  }

  if (cmd === 'init') {
    if (!sub) throw new Error('usage: video init <slug> --topic "..."');
    if (!values.topic) throw new Error('缺少 --topic');
    const dir = await initProject({
      slug: sub,
      topic: values.topic,
      durationS: values.duration ? Number(values.duration) : undefined,
      aspectRatio: values.aspect,
      styleHint: values.style,
      language: values.language,
      bgmFile: values.bgm,
      platform: values.platform,
      factCheck: values['fact-check'],
      resolution: values.resolution,
      force: values.force,
    });
    console.log(`[init] ${dir}`);
    return 0;
  }

  if (cmd === 'plan') {
    if (!sub) throw new Error('usage: video plan <slug>');
    const res = await planProject(sub, { force: values.force, reselect: values.reselect });
    console.log(
      `[plan] ${res.state} · ${res.estimatedDurationS.toFixed(2)}s · compliance=${res.verdict}`,
    );
    console.log(`[plan] card: ${res.cardPath}`);
    if (res.keyframe) console.log(`[plan] keyframe: ${res.keyframe}`);
    return res.code;
  }

  if (cmd === 'approve') {
    if (!sub) throw new Error('usage: video approve <slug>');
    await approve(sub);
    return 0;
  }

  if (cmd === 'run') {
    if (!sub) throw new Error('usage: video run <slug>');
    return await runProject(sub, {
      visual: !values['no-visual'],
      compliance: !values['no-compliance'],
      safeZone: !values['no-safe-zone'],
      quality: values.quality,
    });
  }

  if (cmd === 'cost') {
    if (!sub) throw new Error('usage: video cost <slug>');
    const cfg = await loadLlmConfig();
    const entries = await readUsage(projectDir(sub));
    const s = summarize(entries);
    console.log('');
    console.log(`  ${sub}`);
    console.log(`  calls     ${s.calls}`);
    console.log(`  input     ${s.input.toLocaleString()}`);
    console.log(`  output    ${s.output.toLocaleString()}`);
    console.log(`  cost      ${formatUsd(s.calls ? s.costUsd : null, cfg ?? undefined)}`);
    for (const [purpose, v] of Object.entries(s.byPurpose)) {
      console.log(
        `    ${purpose.padEnd(8)} ${v.calls} 次 · ${v.input} in / ${v.output} out · ${formatUsd(v.costUsd, cfg ?? undefined)}`,
      );
    }
    console.log('');
    return 0;
  }

  if (cmd === 'qa') {
    if (!sub) throw new Error('usage: video qa <slug>');
    const pdir = projectDir(sub);
    const report = await runCheck(path.join(pdir, 'compositions'), pdir);
    console.log('');
    for (const [section, v] of Object.entries(report.bySection)) {
      console.log(
        `  ${v.errors === 0 ? '✓' : '✗'} ${section.padEnd(9)} ${v.errors} errors / ${v.warnings} warnings`,
      );
    }
    for (const f of report.findings.slice(0, 20)) {
      console.log(`    [${f.severity}] ${f.section}/${f.code}: ${f.message.slice(0, 120)}`);
    }
    if (values.visual) {
      const cfg = await loadLlmConfig();
      if (!cfg) throw new Error('LLM 未配置：config/llm.yaml');
      const storyboard = await readJson<{ scenes: StoryboardScene[] }>(
        path.join(pdir, 'storyboard.json'),
      );
      const audio = await readJson<AudioMeta>(path.join(pdir, 'audio', 'audio_meta.json'));
      const timings = computeTimings(storyboard.scenes, audio);
      const times = timings.map((t) => t.start + t.duration / 2);
      const labels = timings.map((t, i) => `${t.scene.id} @ ${times[i].toFixed(1)}s`);
      const visual = await runVisualQa({
        compDir: path.join(pdir, 'compositions'),
        projectDir: pdir,
        cfg,
        times,
        labels,
      });
      if (visual?.error) console.log(`  visual error: ${visual.error}`);
      if (visual) {
        const cost = visual.costUsd === null ? 'n/a' : `$${visual.costUsd.toFixed(4)}`;
        console.log(
          `  visual    ${visual.issues.length} issues · ${visual.usage.input} in / ${visual.usage.output} out · ${cost}`,
        );
        for (const i of visual.issues.slice(0, 10)) {
          console.log(`    [${i.severity}] #${i.frame} ${i.category}: ${i.message}`);
        }
        console.log('');
        return report.ok && visual.ok ? 0 : 5;
      }
    }
    console.log('');
    return report.ok ? 0 : 5;
  }

  if (cmd === 'compliance') {
    const text = positionals.slice(1).join(' ').trim();
    if (!text) throw new Error('usage: video compliance <text>');
    const { rules, ruleset } = await loadRules(values.platform ?? 'generic');
    const findings = scanText(text, 'script', 'input', rules);
    const verdict = verdictOf(findings);
    console.log(`  ruleset ${ruleset} · verdict ${verdict}`);
    for (const f of findings) {
      console.log(`  [${f.severity}] ${f.ruleId}（${f.term}）: ${f.excerpt}`);
    }
    if (!findings.length) console.log('  no findings');
    return verdict === 'block' ? 4 : 0;
  }

  if (cmd === 'distill') {
    if (!sub) throw new Error('usage: video distill <image> --id <kit-id>');
    if (!values.id) throw new Error('缺少 --id');
    const res = await distill({
      image: sub,
      id: values.id,
      base: values.base,
      name: values.name,
      force: values.force,
    });
    console.log(`[distill] ${res.profile.name} -> ${res.dir}`);
    return 0;
  }

  if (cmd === 'sources') {
    const sources = await loadSources();
    const lock = await loadLock();
    if (!sub || sub === 'list') {
      for (const s of sources) {
        const l = lock[s.id];
        console.log(
          `  ${s.id.padEnd(24)} ${s.repo.padEnd(40)} ${(s.pin ? `pin ${s.pin.slice(0, 8)}` : s.branch).padEnd(12)} ${l ? `locked ${l.sha.slice(0, 8)}` : 'not synced'}`,
        );
      }
      return 0;
    }
    if (sub === 'status') {
      for (const s of sources.filter((x) => x.enabled)) {
        const st = await sourceStatus(s);
        const lockedSha = st.locked?.sha?.slice(0, 8) ?? '-';
        const remoteSha = st.remote?.slice(0, 8) ?? '-';
        const state = st.error
          ? `error: ${st.error}`
          : st.locked?.sha === st.remote
            ? 'up-to-date'
            : 'behind';
        console.log(`  ${s.id.padEnd(24)} locked ${lockedSha}  remote ${remoteSha}  ${state}`);
      }
      return 0;
    }
    if (sub === 'sync') {
      const target = positionals[2];
      const list = target
        ? sources.filter((s) => s.id === target)
        : sources.filter((s) => s.enabled);
      if (target && !list.length) throw new Error(`source not found: ${target}`);
      let failed = 0;
      for (const s of list) {
        try {
          const r = await syncSource(s, { force: values.force });
          console.log(`  ${s.id} ${r.reused ? 'cached' : 'synced'} ${r.sha.slice(0, 10)} -> ${r.dir}`);
        } catch (err) {
          failed += 1;
          console.error(`  ${s.id} failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      return failed ? 1 : 0;
    }
    throw new Error(`unknown sources subcommand: ${sub}`);
  }

  if (cmd === 'explore') {
    if (!sub) throw new Error('usage: video explore <slug> [--kits a,b,c]');
    const ids = values.kits
      ? values.kits.split(',').map((s) => s.trim()).filter(Boolean)
      : undefined;
    const res = await explore(sub, ids);
    console.log(`[explore] ${res.kits.join(', ')}`);
    console.log(`[explore] board: ${res.board}`);
    console.log(`[explore] html:  ${res.html}`);
    return 0;
  }

  if (cmd === 'open') {
    if (!sub) throw new Error('usage: video open <slug> [--plan|--board|--video] [--print]');
    const target: OpenTarget | undefined = values.plan
      ? 'plan'
      : values.board
        ? 'board'
        : values.video
          ? 'video'
          : undefined;
    const file = await openProject(sub, { target, print: values.print });
    console.log(`[open] ${file}`);
    return 0;
  }

  if (cmd === 'preview') {
    if (!sub) throw new Error('usage: video preview <slug> [--stop]');
    const pdir = projectDir(sub);
    const compDir = path.join(pdir, 'compositions');
    if (!values.stop && !(await exists(path.join(compDir, 'index.html')))) {
      throw new Error('还没有 composition：先运行 `pnpm video build ' + sub + '`');
    }
    const args = [HF_BIN, 'preview', ...(values.stop ? ['--stop'] : ['--background'])];
    const res = await run(process.execPath, args, { cwd: compDir, verbose: false });
    if (res.code !== 0) {
      throw new Error(`hyperframes preview failed (${res.code})\n${res.stderr.slice(-2000)}`);
    }
    console.log((res.stdout || res.stderr).trim());
    return 0;
  }

  if (cmd === 'kit') {
    if (sub === 'lint') {
      if (!arg) throw new Error('usage: video kit lint <kit-id>');
      const issues = await lintKit(arg);
      if (!issues.length) {
        console.log(`[kit] ${arg}: ok`);
        return 0;
      }
      for (const i of issues) console.log(`[kit] ${i.file}:${i.line} ${i.rule} — ${i.message}`);
      return 1;
    }
    if (sub === 'show') {
      if (!arg) throw new Error('usage: video kit show <kit-id>');
      const kit = await loadKit(arg);
      console.log(JSON.stringify(kit.meta, null, 2));
      return 0;
    }
    throw new Error(`unknown kit subcommand: ${sub}`);
  }

  if (cmd === 'build') {
    if (!sub) throw new Error('usage: video build <slug>');
    const res = await build(sub, {
      force: values.force,
      quality: values.quality,
      visual: !values['no-visual'],
      compliance: !values['no-compliance'],
      safeZone: !values['no-safe-zone'],
    });
    console.log(
      res.cacheHit
        ? `[build] cached · ${res.durationS.toFixed(2)}s · ${res.output}`
        : `[build] done · ${res.durationS.toFixed(2)}s · ${res.output}`,
    );
    return res.complianceBlocked ? 4 : 0;
  }

  if (cmd === 'status') {
    if (!sub) throw new Error('usage: video status <slug>');
    await status(sub);
    return 0;
  }

  console.log(USAGE);
  return 2;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    console.error(`\n[error] ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });

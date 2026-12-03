#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { doctor } from './pipeline/doctor.js';
import { build } from './pipeline/build.js';
import { status } from './pipeline/status.js';
import { lintKit, loadKit } from './kit/load.js';

const USAGE = `
  video <command> [options]

  doctor                    检查环境依赖（node / ffmpeg / edge-tts / hyperframes / chrome）
  kit lint <kit-id>         校验一套风格 kit（裸色值、字号字面量、非确定性调用）
  kit show <kit-id>         打印 kit 元数据
  build <slug> [--force]    端到端构建：TTS → 字幕 → 合成 → 渲染 → 混音 → MP4
                [--quality draft|looks|delivery]
  status <slug>             查看项目状态与产物

  M0 只有这一条主链路：projects/<slug>/{project.json,script.json,storyboard.json} → deliverables/video.mp4
`;

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      force: { type: 'boolean', default: false },
      quality: { type: 'string', default: 'looks' },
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
    const res = await build(sub, { force: values.force, quality: values.quality });
    console.log(
      res.cacheHit
        ? `[build] cached · ${res.durationS.toFixed(2)}s · ${res.output}`
        : `[build] done · ${res.durationS.toFixed(2)}s · ${res.output}`,
    );
    return 0;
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
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(`\n[error] ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });

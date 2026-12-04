import { promises as fs } from 'node:fs';
import { run } from '../lib/exec.js';
import { HF_BIN, GSAP_SRC } from '../lib/paths.js';
import { exists } from '../lib/fsx.js';
import { llmConfigStatus } from '../llm/config.js';

interface Check {
  name: string;
  ok: boolean;
  required: boolean;
  detail: string;
}

async function firstLine(cmd: string, args: string[]): Promise<string> {
  const res = await run(cmd, args);
  if (res.code !== 0) return '';
  return (res.stdout || res.stderr).split(/\r?\n/)[0]?.trim() ?? '';
}

export function installHint(name: string, platform: NodeJS.Platform = process.platform): string | null {
  const win = platform === 'win32';
  const mac = platform === 'darwin';
  switch (name) {
    case 'node':
      return win ? 'winget install OpenJS.NodeJS.LTS' : 'https://nodejs.org/en/download';
    case 'ffmpeg':
    case 'ffprobe':
      return win ? 'winget install Gyan.FFmpeg' : mac ? 'brew install ffmpeg' : 'sudo apt install ffmpeg';
    case 'python+edge-tts':
      return win
        ? 'winget install Python.Python.3.12 && python -m pip install edge-tts'
        : 'python3 -m pip install edge-tts';
    case 'hyperframes':
    case 'gsap':
      return 'pnpm install';
    case 'chrome':
      return win
        ? 'winget install Google.Chrome'
        : mac
          ? 'brew install --cask google-chrome'
          : 'sudo apt install chromium';
    case 'llm config':
      return win
        ? 'copy config\\llm.example.yaml config\\llm.yaml  # 然后填入 apiKey'
        : 'cp config/llm.example.yaml config/llm.yaml  # 然后填入 apiKey';
    default:
      return null;
  }
}

export async function doctor(): Promise<boolean> {
  const checks: Check[] = [];
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  checks.push({
    name: 'node',
    ok: nodeMajor >= 22,
    required: true,
    detail: process.version,
  });

  const ffmpeg = await firstLine('ffmpeg', ['-version']);
  checks.push({ name: 'ffmpeg', ok: Boolean(ffmpeg), required: true, detail: ffmpeg.slice(0, 72) });

  const ffprobe = await firstLine('ffprobe', ['-version']);
  checks.push({ name: 'ffprobe', ok: Boolean(ffprobe), required: true, detail: ffprobe.slice(0, 72) });

  const py = await run(process.env.VDS_PYTHON ?? 'python', [
    '-c',
    'import sys, edge_tts; print(sys.version.split()[0], "edge-tts", getattr(edge_tts, "__version__", "?"))',
  ]);
  checks.push({
    name: 'python+edge-tts',
    ok: py.code === 0,
    required: true,
    detail: py.code === 0 ? py.stdout.trim() : 'python 或 edge-tts 不可用',
  });

  checks.push({
    name: 'hyperframes',
    ok: await exists(HF_BIN),
    required: true,
    detail: (await exists(HF_BIN)) ? 'node_modules/hyperframes (pinned)' : '未安装，运行 pnpm install',
  });

  checks.push({
    name: 'gsap',
    ok: await exists(GSAP_SRC),
    required: true,
    detail: (await exists(GSAP_SRC)) ? 'node_modules/gsap' : '未安装，运行 pnpm install',
  });

  const chromeCandidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        ]
      : process.platform === 'darwin'
        ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
        : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  let chrome = '';
  for (const c of chromeCandidates) {
    if (await exists(c)) {
      chrome = c;
      break;
    }
  }
  checks.push({ name: 'chrome', ok: Boolean(chrome), required: true, detail: chrome || '未找到 Chrome' });

  const llm = await llmConfigStatus();
  checks.push({
    name: 'llm config',
    ok: llm.configured,
    required: false,
    detail: llm.configured
      ? `${llm.protocol} · ${llm.baseUrl} · ${llm.model}`
      : (llm.reason ?? '未配置'),
  });

  console.log('');
  console.log('  Video Director Studio · doctor');
  console.log('');
  for (const c of checks) {
    const mark = c.ok ? '✓' : c.required ? '✗' : '○';
    console.log(`  ${mark} ${c.name.padEnd(16)} ${c.detail}`);
  }
  const missing = checks.filter((c) => !c.ok);
  const failed = checks.filter((c) => c.required && !c.ok);
  if (missing.length) {
    console.log('  修复命令：');
    for (const c of missing) {
      const hint = installHint(c.name);
      if (hint) console.log(`   ${c.name.padEnd(16)} ${hint}`);
    }
    console.log('');
  }
  console.log(failed.length ? `  ${failed.length} 项必需依赖缺失` : '  全部必需依赖就绪');
  console.log('');
  return failed.length === 0;
}

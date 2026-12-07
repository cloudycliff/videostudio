import path from 'node:path';
import { PROJECTS_DIR } from '../lib/paths.js';
import { loadKit } from '../kit/load.js';
import { writeJson, writeText, ensureDir, exists } from '../lib/fsx.js';
import { renderPreset, type Resolution } from './resolution.js';

export interface InitOptions {
  slug: string;
  topic: string;
  durationS?: number;
  aspectRatio?: string;
  styleHint?: string;
  language?: string;
  bgmFile?: string;
  platform?: string;
  factCheck?: boolean;
  resolution?: string;
  force?: boolean;
}

const DIMS: Record<string, [number, number]> = {
  '16:9': [1920, 1080],
  '9:16': [1080, 1920],
  '3:4': [1080, 1440],
  '1:1': [1080, 1080],
};

export async function initProject(opts: InitOptions): Promise<string> {
  const slug = opts.slug;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    throw new Error(`slug 只能包含小写字母、数字和连字符：${slug}`);
  }
  const dir = path.join(PROJECTS_DIR, slug);
  if ((await exists(path.join(dir, 'project.json'))) && !opts.force) {
    throw new Error(`项目已存在：${slug}（加 --force 覆盖）`);
  }

  const aspectRatio = opts.aspectRatio ?? '16:9';
  if (!DIMS[aspectRatio]) {
    throw new Error(`不支持的画幅：${aspectRatio}（可选：${Object.keys(DIMS).join(' / ')}）`);
  }
  let [width, height] = DIMS[aspectRatio];
  const kitId = opts.styleHint ?? 'auto';
  let kitVersion = '0';
  if (kitId !== 'auto') {
    const kit = await loadKit(kitId);
    kitVersion = kit.meta.version;
    if (!kit.meta.aspectRatios.includes(aspectRatio)) {
      throw new Error(
        `kit ${kitId} 不支持 ${aspectRatio}（支持：${kit.meta.aspectRatios.join(', ')}）`,
      );
    }
    const profile = kit.tokens.canvas.profiles?.[aspectRatio];
    if (profile) {
      width = profile.width;
      height = profile.height;
    }
  }
  const language = opts.language ?? 'zh';
  const durationS = opts.durationS ?? 45;
  const resolution = opts.resolution ?? '1080p';
  if (!['1080p', '1440p', '4k'].includes(resolution)) {
    throw new Error(`不支持的分辨率：${resolution}（可选：1080p / 1440p / 4k）`);
  }
  if (resolution !== '1080p' && !renderPreset(aspectRatio, resolution as Resolution)) {
    throw new Error(`${aspectRatio} 暂不支持 ${resolution} 输出（仅 16:9 / 9:16 / 1:1 可升采样）`);
  }

  const project = {
    schemaVersion: 1,
    slug,
    state: 'BRIEF_LOCKED',
    topic: opts.topic,
    targetDurationS: durationS,
    aspectRatio,
    resolution,
    language,
    targetPlatform: opts.platform ?? 'generic',
    factCheck: opts.factCheck === true,
    kit: { id: kitId, version: kitVersion },
    fps: 30,
    width,
    height,
    audio: {
      voiceover: true,
      voice: 'zh-CN-XiaoxiaoNeural',
      rate: '+0%',
      bgm: true,
      bgmMood: 'tech',
      bgmVolume: 0.32,
      bpm: 90,
      bgmFile: opts.bgmFile ? path.resolve(opts.bgmFile) : undefined,
    },
    aigcLabel: true,
    brand: { enabled: true },
    approval: null,
  };

  await ensureDir(dir);
  await writeJson(path.join(dir, 'project.json'), project);
  await writeText(
    path.join(dir, 'brief.md'),
    [
      `# ${slug}`,
      '',
      `- topic: ${opts.topic}`,
      `- aspect_ratio: ${aspectRatio}`,
      `- target_duration_s: ${durationS}`,
      '- fps: 30',
      `- language: ${language}`,
      `- target_platform: ${opts.platform ?? 'generic'}`,
      '- voiceover: true',
      '- bgm: true',
      '- subtitles: true',
      `- style_hint: ${kitId}`,
      '',
      '## 补充说明',
      '',
      '（可在这里补充受众、语气、必须包含/避免的内容；`video plan` 会读取本文件。）',
      '',
    ].join('\n'),
  );

  return dir;
}

import path from 'node:path';
import { promises as fs } from 'node:fs';
import { loadKit, tokensToCss } from '../kit/load.js';
import { projectDir, GSAP_SRC } from '../lib/paths.js';
import { readJson, writeJson, writeText, ensureDir, exists, readText } from '../lib/fsx.js';
import { sha256 } from '../lib/hash.js';
import { ensureAudio } from './audio.js';
import { renderComposition, buildBgm, mixAudio, muxVideo, probeDuration } from './render.js';
import { runCheck } from './qa.js';
import { runVisualQa } from './visualQa.js';
import { loadLlmConfig } from '../llm/config.js';

export interface Project {
  schemaVersion: number;
  slug: string;
  state: string;
  kit: { id: string; version: string };
  fps: number;
  width: number;
  height: number;
  targetDurationS: number;
  audio: {
    voiceover: boolean;
    voice: string;
    rate: string;
    bgm: boolean;
    bgmMood: string;
    bgmVolume: number;
    bpm: number;
  };
  approval: unknown;
}

export interface ScriptLine {
  id: string;
  text: string;
  pauseAfterS?: number;
}

export interface StoryboardScene {
  id: string;
  component: string;
  lineIds: string[];
  props: Record<string, unknown>;
}

export interface AudioLine {
  id: string;
  text: string;
  startS: number;
  endS: number;
  pauseAfterS: number;
  words: { w: string; s: number; e: number }[];
}

export interface AudioMeta {
  schemaVersion: number;
  fps: number;
  durationS: number;
  voice: { provider: string; voice: string; rate: string };
  lines: AudioLine[];
  beats: { bpm: number; gridS: number; downbeats: number[]; source: string };
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const nl2br = (s: string): string => esc(s).replace(/\n/g, '<br>');

function fill(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k] ?? ''));
}

function varsFor(scene: StoryboardScene): Record<string, string | number> {
  const p = scene.props as Record<string, any>;
  switch (scene.component) {
    case 'title':
      return { kicker: esc(String(p.kicker ?? '')), title: nl2br(String(p.title ?? '')) };
    case 'bullets': {
      const items = (p.items ?? []) as string[];
      return {
        heading: esc(String(p.heading ?? '')),
        items: items
          .map(
            (t, i) =>
              `<div class="bullet anim"><span class="idx">${String(i + 1).padStart(2, '0')}</span><span>${esc(t)}</span></div>`,
          )
          .join(''),
      };
    }
    case 'cards': {
      const cards = (p.cards ?? []) as { tag: string; title: string; desc: string }[];
      return {
        cards: cards
          .map(
            (c) =>
              `<div class="card anim"><div class="tag">${esc(c.tag)}</div><div class="card-title">${esc(c.title)}</div><div class="card-desc">${esc(c.desc)}</div></div>`,
          )
          .join(''),
      };
    }
    case 'matrix': {
      const n = Number(p.size ?? 6);
      const hotRow = Number(p.hotRow ?? -1);
      const hotCol = Number(p.hotCol ?? -1);
      const cells: string[] = [];
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          let cls = 'cell';
          if (r === hotRow && c === hotCol) cls += ' hot-2';
          else if (r === hotRow || c === hotCol) cls += ' hot-1';
          const val =
            r === hotRow || c === hotCol ? (0.4 + 0.1 * ((r * 3 + c) % 6)).toFixed(1) : '';
          cells.push(`<div class="${cls}">${val}</div>`);
        }
      }
      return {
        title: esc(String(p.title ?? '')),
        size: n,
        cells: cells.join(''),
        legendHot: esc(String(p.legendHot ?? '')),
        legendCold: esc(String(p.legendCold ?? '')),
      };
    }
    default:
      throw new Error(`unknown component: ${scene.component}`);
  }
}

export function buildHtml(
  project: Project,
  audio: AudioMeta,
  timings: { scene: StoryboardScene; start: number; duration: number }[],
  componentTexts: Record<string, string>,
): string {
  const scenesHtml = timings
    .map((t) => {
      const tpl = componentTexts[`${t.scene.component}.html`];
      if (!tpl) throw new Error(`component template missing: ${t.scene.component}.html`);
      return [
        `<section id="scene-${t.scene.id}" class="scene clip" data-scene="${t.scene.id}" data-start="${t.start.toFixed(3)}" data-duration="${t.duration.toFixed(3)}" data-track-index="0">`,
        '  <div class="scene-glow"></div>',
        fill(tpl, varsFor(t.scene)),
        '</section>',
      ].join('\n');
    })
    .join('\n');

  const captionsHtml = project.audio.voiceover
    ? audio.lines
        .map(
          (l) =>
            `<div class="caption" id="caption-${l.id}" data-caption="${l.id}" data-start="${l.startS.toFixed(3)}" data-duration="${(l.endS - l.startS).toFixed(3)}">${esc(l.text)}</div>`,
        )
        .join('\n')
    : '';

  const enters = timings
    .map((t, i) =>
      i === 0
        ? `enterVisible('[data-scene="${t.scene.id}"] .anim', 0);`
        : `enter('[data-scene="${t.scene.id}"] .anim', ${(t.start + 0.08).toFixed(3)});`,
    )
    .join('\n');
  const captionTweens = project.audio.voiceover
    ? audio.lines
        .map(
          (l) =>
            `tl.fromTo('[data-caption="${l.id}"]', { opacity: 0 }, { opacity: 1, duration: 0.18, ease: "power2.out" }, ${l.startS.toFixed(3)});`,
        )
        .join('\n')
    : '';

  return `<!doctype html>
<html lang="zh" data-resolution="landscape">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=${project.width}, height=${project.height}" />
  <link rel="stylesheet" href="kit.css" />
  <script src="vendor/gsap.min.js"></script>
</head>
<body>
  <div id="root"
       data-composition-id="main"
       data-start="0"
       data-duration="${audio.durationS.toFixed(3)}"
       data-width="${project.width}"
       data-height="${project.height}"
       data-fps="${project.fps}">
    <div class="grid-bg"></div>
    <div class="vignette"></div>
${scenesHtml}
    <div class="caption-layer">
${captionsHtml}
    </div>
  </div>
  <script>
    window.__timelines = window.__timelines || {};
    const tl = gsap.timeline({ paused: true });
    const enter = (sel, at) => {
      const nodes = Array.from(document.querySelectorAll(sel));
      if (!nodes.length) return;
      tl.fromTo(nodes, { opacity: 0, y: 26 }, { opacity: 1, y: 0, duration: 0.42, ease: "power3.out", stagger: 0.06 }, at);
    };
    const enterVisible = (sel, at) => {
      const nodes = Array.from(document.querySelectorAll(sel));
      if (!nodes.length) return;
      tl.fromTo(nodes, { opacity: 1, y: 10 }, { opacity: 1, y: 0, duration: 0.42, ease: "power3.out", stagger: 0.06 }, at);
    };
${enters}
${captionTweens}
    tl.seek(0);
    window.__timelines["main"] = tl;
  </script>
</body>
</html>
`;
}

export interface BuildResult {
  cacheHit: boolean;
  output: string;
  inputHash: string;
  durationS: number;
}
export async function build(
  slug: string,
  opts: { force?: boolean; quality?: string } = {},
): Promise<BuildResult> {
  const pdir = projectDir(slug);
  const projectPath = path.join(pdir, 'project.json');
  if (!(await exists(projectPath))) throw new Error(`project not found: ${projectPath}`);
  const project = await readJson<Project>(projectPath);
  const kit = await loadKit(project.kit.id);

  const storyboardRaw = await readText(path.join(pdir, 'storyboard.json'));
  const storyboard = JSON.parse(storyboardRaw) as { schemaVersion: number; scenes: StoryboardScene[] };
  const scriptRaw = await readText(path.join(pdir, 'script.json'));

  const metaPath = path.join(pdir, 'audio', 'audio_meta.json');
  if (opts.force || !(await exists(metaPath))) {
    await ensureAudio(pdir, project.fps, project.audio.bpm ?? 90);
  }
  const audioRaw = await readText(metaPath);
  const audio = JSON.parse(audioRaw) as AudioMeta;

  const lineMap = new Map(audio.lines.map((l) => [l.id, l]));
  const timings = storyboard.scenes.map((scene) => {
    const lines = scene.lineIds.map((id) => lineMap.get(id)).filter(Boolean) as AudioLine[];
    if (!lines.length) throw new Error(`scene ${scene.id} has no matching audio lines`);
    const start = Math.min(...lines.map((l) => l.startS));
    const end = Math.max(...lines.map((l) => l.endS));
    return { scene, start, duration: Math.max(0.8, end - start) };
  });
  // The final scene holds until the audio ends; otherwise the tail renders black.
  const last = timings[timings.length - 1];
  if (last) last.duration = Math.max(last.duration, audio.durationS - last.start);

  const compSrcDir = path.join(kit.dir, 'components');
  const cssRaw = await readText(path.join(compSrcDir, 'components.css'));
  const componentFiles = (await fs.readdir(compSrcDir)).filter((f) => f.endsWith('.html')).sort();
  const componentTexts: Record<string, string> = {};
  for (const f of componentFiles) componentTexts[f] = await readText(path.join(compSrcDir, f));

  const css = tokensToCss(kit.tokens) + '\n\n' + cssRaw;
  const html = buildHtml(project, audio, timings, componentTexts);

  const compDir = path.join(pdir, 'compositions');
  await ensureDir(path.join(compDir, 'vendor'));
  await fs.copyFile(GSAP_SRC, path.join(compDir, 'vendor', 'gsap.min.js'));
  await writeText(path.join(compDir, 'kit.css'), css);
  await writeText(path.join(compDir, 'index.html'), html);
  await writeJson(path.join(compDir, 'hyperframes.json'), {
    $schema: 'https://hyperframes.heygen.com/schema/hyperframes.json',
    paths: { components: 'components', assets: 'assets' },
  });
  await writeJson(path.join(compDir, 'meta.json'), {
    id: slug,
    name: slug,
    createdAt: '1970-01-01T00:00:00.000Z',
  });

  const inputHash = sha256(
    [
      'm2.2',
      kit.tokensRaw,
      css,
      componentFiles.map((f) => f + '\u0000' + componentTexts[f]).join('\n'),
      storyboardRaw,
      scriptRaw,
      audioRaw,
      html,
      String(project.fps),
    ].join('\u0000'),
  );

  const reportPath = path.join(pdir, 'reports', 'build.json');
  const outFile = path.join(pdir, 'deliverables', 'video.mp4');
  if (!opts.force && (await exists(reportPath)) && (await exists(outFile))) {
    const prev = await readJson<{ inputHash?: string }>(reportPath);
    if (prev.inputHash === inputHash) {
      console.log(`[build] cache hit ${inputHash.slice(0, 18)}… -> ${outFile}`);
      return { cacheHit: true, output: outFile, inputHash, durationS: audio.durationS };
    }
  }

  const rawVideo = path.join(pdir, 'renders', 'raw.mp4');
  const qa = await runCheck(compDir, pdir);
  if (!qa.ok) {
    throw new Error(
      `QA 技术检查失败：${qa.errors} 个错误，详见 reports/qa-technical.json`,
    );
  }

  const llmCfg = await loadLlmConfig();
  if (llmCfg?.qa.visual) {
    const midpoints = timings.map((t) => t.start + t.duration / 2);
    const labels = timings.map(
      (t, i) => `${t.scene.id} @ ${midpoints[i].toFixed(1)}s`,
    );
    const visual = await runVisualQa({
      compDir,
      projectDir: pdir,
      cfg: llmCfg,
      times: midpoints,
      labels,
    });
    if (visual?.error) console.warn(`[qa] 视觉检查未完成：${visual.error}`);
    if (visual && !visual.ok) {
      const blocked = visual.issues.filter((i) => i.severity === 'block').length;
      if (llmCfg.qa.blockOnVisual) {
        throw new Error(`视觉 QA 阻断：${blocked} 项，详见 reports/qa-visual.json`);
      }
      console.warn(
        `[qa] 视觉检查有 ${blocked} 项阻断级问题（未拦截，见 reports/qa-visual.json）`,
      );
    }
  }
  await renderComposition(compDir, rawVideo, opts.quality ?? 'looks', project.fps);

  const bgmPath = path.join(pdir, 'audio', 'bgm.wav');
  const mixPath = path.join(pdir, 'audio', 'mix.wav');
  const voicePath = project.audio.voiceover ? path.join(pdir, 'audio', 'voice_full.wav') : null;
  if (!project.audio.bgm) throw new Error('M0 requires bgm=true');
  await buildBgm(audio.durationS + 0.5, bgmPath);
  await mixAudio(voicePath, bgmPath, mixPath, project.audio.bgmVolume ?? 0.32);
  await muxVideo(rawVideo, mixPath, outFile);

  const videoDuration = await probeDuration(outFile);
  await writeJson(reportPath, {
    schemaVersion: 1,
    inputHash,
    builtAt: new Date().toISOString(),
    audioDurationS: audio.durationS,
    videoDurationS: Number(videoDuration.toFixed(3)),
    frames: Math.round(audio.durationS * project.fps),
    quality: opts.quality ?? 'looks',
    cacheHit: false,
    llmCalls: 0,
  });

  return { cacheHit: false, output: outFile, inputHash, durationS: videoDuration };
}

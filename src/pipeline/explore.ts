import path from 'node:path';
import { promises as fs } from 'node:fs';
import { projectDir, GSAP_SRC } from '../lib/paths.js';
import { readJson, writeJson, writeText, ensureDir } from '../lib/fsx.js';
import { loadComponentAssets } from '../kit/load.js';
import { listKits } from '../kit/select.js';
import { computeTimings } from './timings.js';
import { buildSceneHtml, type AudioMeta, type Project, type StoryboardScene } from './build.js';
import { snapshotComposition } from './render.js';
import { runOrThrow } from '../lib/exec.js';

export function xstackLayout(n: number): string {
  if (n <= 1) return '0_0';
  if (n === 2) return '0_0|w0_0';
  if (n === 3) return '0_0|w0_0|w0+w1_0';
  return '0_0|w0_0|0_h0|w0_h0';
}

async function tile(files: string[], out: string): Promise<void> {
  const n = files.length;
  if (n === 1) {
    await fs.copyFile(files[0], out);
    return;
  }
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  for (const file of files) args.push('-i', file);
  args.push(
    '-filter_complex',
    `xstack=inputs=${n}:layout=${xstackLayout(n)}[v]`,
    '-map',
    '[v]',
    '-frames:v',
    '1',
    out,
  );
  await runOrThrow('ffmpeg', args);
}

export async function explore(
  slug: string,
  kitIds?: string[],
): Promise<{ board: string; html: string; kits: string[] }> {
  const pdir = projectDir(slug);
  const project = await readJson<Project>(path.join(pdir, 'project.json'));
  const storyboard = await readJson<{ scenes: StoryboardScene[] }>(
    path.join(pdir, 'storyboard.json'),
  );
  const audio = await readJson<AudioMeta>(path.join(pdir, 'audio', 'audio_meta.json'));
  const timings = computeTimings(storyboard.scenes, audio);
  const first = timings[0];
  if (!first) throw new Error('project has no scenes');

  const all = await listKits();
  const chosen = kitIds?.length ? all.filter((k) => kitIds.includes(k.meta.id)) : all;
  if (!chosen.length) throw new Error('no kits selected');

  const boardsDir = path.join(pdir, 'boards');
  await ensureDir(boardsDir);
  const results: { kit: string; name: string; image: string }[] = [];

  for (const kit of chosen) {
    const assets = await loadComponentAssets(kit);
    const compDir = path.join(pdir, 'explore', kit.meta.id);
    await ensureDir(path.join(compDir, 'vendor'));
    await fs.copyFile(GSAP_SRC, path.join(compDir, 'vendor', 'gsap.min.js'));
    await writeText(path.join(compDir, 'kit.css'), assets.css);
    await writeText(
      path.join(compDir, 'index.html'),
      buildSceneHtml(project, audio, first, assets.texts),
    );
    await writeJson(path.join(compDir, 'hyperframes.json'), {
      $schema: 'https://hyperframes.heygen.com/schema/hyperframes.json',
      paths: { components: 'components', assets: 'assets' },
    });
    await writeJson(path.join(compDir, 'meta.json'), {
      id: `${slug}-explore-${kit.meta.id}`,
      name: `${slug}-explore-${kit.meta.id}`,
      createdAt: '1970-01-01T00:00:00.000Z',
    });

    const at = Math.min(1.1, first.duration / 2);
    const png = await snapshotComposition(compDir, at, path.join(compDir, '.snapshot'));
    const image = `explore-${kit.meta.id}.png`;
    await fs.copyFile(png, path.join(boardsDir, image));
    results.push({ kit: kit.meta.id, name: kit.meta.name, image });
  }

  const board = path.join(boardsDir, 'explore.png');
  await tile(
    results.map((r) => path.join(boardsDir, r.image)),
    board,
  );

  const html = [
    '<!doctype html>',
    '<meta charset="utf-8" />',
    `<title>${slug} · style explore</title>`,
    '<style>',
    'body{background:#101010;color:#eee;font-family:system-ui,sans-serif;padding:24px}',
    '.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:20px}',
    'figure{margin:0}img{width:100%;display:block;border:1px solid #333}',
    'figcaption{margin-top:8px;font-size:14px;color:#bbb}',
    'code{color:#d8b45a}',
    '</style>',
    `<h1 style="font-size:18px;margin:0 0 16px">${slug} · 场景 ${first.scene.id}</h1>`,
    '<div class="grid">',
    ...results.map(
      (r) =>
        `<figure><img src="${r.image}" /><figcaption>${r.name} <code>${r.kit}</code></figcaption></figure>`,
    ),
    '</div>',
  ].join('\n');
  const htmlPath = path.join(boardsDir, 'explore.html');
  await writeText(htmlPath, html);
  await writeJson(path.join(boardsDir, 'explore.json'), {
    schemaVersion: 1,
    slug,
    scene: first.scene.id,
    kits: results,
  });

  return { board, html: htmlPath, kits: results.map((r) => r.kit) };
}

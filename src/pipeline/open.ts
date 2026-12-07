import path from 'node:path';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { exists, readText, writeText, ensureDir } from '../lib/fsx.js';
import { projectDir } from '../lib/paths.js';

export type OpenTarget = 'plan' | 'board' | 'video';

export interface Artifact {
  kind: 'markdown' | 'html' | 'image' | 'video';
  path: string;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function inline(text: string): string {
  return esc(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img alt="$1" src="$2" />');
}

/** Minimal Markdown renderer for the plan card (headings, lists, tables, images). */
export function markdownToHtml(md: string, title = 'plan'): string {
  const lines = md.split(/\r?\n/);
  const out: string[] = [];
  let inList = false;
  let inTable = false;

  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };
  const closeTable = () => {
    if (inTable) {
      out.push('</tbody></table>');
      inTable = false;
    }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      closeTable();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }
    if (/^\|/.test(line)) {
      closeList();
      if (/^\|\s*-{2,}/.test(line)) continue; // separator row
      const cells = line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      if (!inTable) {
        out.push('<table><tbody>');
        inTable = true;
        out.push(`<tr>${cells.map((c) => `<th>${inline(c)}</th>`).join('')}</tr>`);
      } else {
        out.push(`<tr>${cells.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`);
      }
      continue;
    }
    closeTable();
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${inline(bullet[1])}</li>`);
      continue;
    }
    closeList();
    if (!line) continue;
    out.push(`<p>${inline(line)}</p>`);
  }
  closeList();
  closeTable();

  return `<!doctype html>
<html lang="zh">
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { max-width: 900px; margin: 0 auto; padding: 32px 20px 80px;
         font: 16px/1.7 system-ui, -apple-system, "Segoe UI", sans-serif; }
  h1 { font-size: 26px; margin: 0 0 16px; }
  h2 { font-size: 20px; margin: 28px 0 10px; padding-top: 12px; border-top: 1px solid #8883; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 14px; }
  th, td { border: 1px solid #8884; padding: 6px 10px; text-align: left; vertical-align: top; }
  th { background: #8881; }
  img { max-width: 100%; border-radius: 8px; margin: 12px 0; }
  code { background: #8881; padding: 1px 5px; border-radius: 4px; font-size: 13px; }
  ul { padding-left: 22px; }
</style>
<body>
${out.join('\n')}
</body>
</html>
`;
}

export async function pickArtifact(slug: string, target?: OpenTarget): Promise<Artifact> {
  const pdir = projectDir(slug);
  const plan = path.join(pdir, 'reports', 'plan-card.md');
  const explore = path.join(pdir, 'boards', 'explore.html');
  const keyframe = path.join(pdir, 'boards', 'keyframe-01.png');
  const video = path.join(pdir, 'deliverables', 'video.mp4');

  const has = await exists;
  if (target === 'plan') {
    if (!(await has(plan))) throw new Error('还没有计划卡：先运行 `pnpm video plan ' + slug + '`');
    return { kind: 'markdown', path: plan };
  }
  if (target === 'board') {
    if (await has(explore)) return { kind: 'html', path: explore };
    if (await has(keyframe)) return { kind: 'image', path: keyframe };
    throw new Error('还没有对比板或定妆帧：先运行 `plan` 或 `explore`');
  }
  if (target === 'video') {
    if (!(await has(video))) throw new Error('还没有成片：先运行 `pnpm video run ' + slug + '`');
    return { kind: 'video', path: video };
  }

  if (await has(plan)) return { kind: 'markdown', path: plan };
  if (await has(explore)) return { kind: 'html', path: explore };
  if (await has(keyframe)) return { kind: 'image', path: keyframe };
  if (await has(video)) return { kind: 'video', path: video };
  throw new Error(`项目 ${slug} 还没有可打开的产物`);
}

export function openExternal(file: string): void {
  const platform = process.platform;
  const child =
    platform === 'win32'
      ? spawn('cmd', ['/c', 'start', '', file], { detached: true, stdio: 'ignore' })
      : platform === 'darwin'
        ? spawn('open', [file], { detached: true, stdio: 'ignore' })
        : spawn('xdg-open', [file], { detached: true, stdio: 'ignore' });
  child.unref();
}

export async function openProject(
  slug: string,
  opts: { target?: OpenTarget; print?: boolean } = {},
): Promise<string> {
  const artifact = await pickArtifact(slug, opts.target);
  if (artifact.kind === 'markdown') {
    const md = await readText(artifact.path);
    const htmlPath = artifact.path.replace(/\.md$/, '.html');
    await ensureDir(path.dirname(htmlPath));
    await writeText(htmlPath, markdownToHtml(md, slug));
    if (!opts.print) openExternal(htmlPath);
    return htmlPath;
  }
  if (!opts.print) openExternal(artifact.path);
  return artifact.path;
}

import path from 'node:path';
import { promises as fs, createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import YAML from 'yaml';
import { ROOT, CACHE_DIR } from '../lib/paths.js';
import { readText, writeJson, ensureDir, exists } from '../lib/fsx.js';
import { run } from '../lib/exec.js';

export interface Source {
  id: string;
  repo: string;
  branch: string;
  pin?: string;
  enabled: boolean;
}

export interface LockEntry {
  repo: string;
  ref: string;
  sha: string;
  syncedAt: string;
}

export type Lock = Record<string, LockEntry>;

const SOURCES_PATH = path.join(ROOT, 'registry', 'sources.yaml');
const LOCK_PATH = path.join(CACHE_DIR, 'sources.lock.json');
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function parseSources(raw: unknown): Source[] {
  const doc = raw as { sources?: unknown };
  if (!doc || !Array.isArray(doc.sources)) throw new Error('sources.yaml 缺少 sources 数组');
  const seen = new Set<string>();
  return doc.sources.map((item, index) => {
    const s = item as Record<string, unknown>;
    const id = String(s.id ?? '').trim();
    const repo = String(s.repo ?? '').trim();
    if (!id) throw new Error(`sources[${index}] 缺少 id`);
    if (seen.has(id)) throw new Error(`sources id 重复：${id}`);
    seen.add(id);
    if (!REPO_RE.test(repo)) throw new Error(`sources[${id}] repo 必须是 owner/name：${repo}`);
    return {
      id,
      repo,
      branch: String(s.branch ?? 'main'),
      pin: s.pin ? String(s.pin).trim() : undefined,
      enabled: s.enabled !== false,
    };
  });
}

export async function loadSources(): Promise<Source[]> {
  return parseSources(YAML.parse(await readText(SOURCES_PATH)));
}

export async function loadLock(): Promise<Lock> {
  try {
    return JSON.parse(await fs.readFile(LOCK_PATH, 'utf8')) as Lock;
  } catch {
    return {};
  }
}

export function sourceDir(id: string, sha: string): string {
  return path.join(CACHE_DIR, 'sources', id, sha);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function download(url: string, dest: string): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': 'video-director-studio' },
        signal: AbortSignal.timeout(300_000),
      });
      if (!res.ok || !res.body) throw new Error(`下载失败 ${res.status}`);
      await pipeline(Readable.fromWeb(res.body as any), createWriteStream(dest));
      return;
    } catch (err) {
      lastError = err;
      await fs.rm(dest, { force: true }).catch(() => {});
      if (attempt === 0) await sleep(1500);
    }
  }
  throw lastError;
}

export async function resolveSha(repo: string, ref: string): Promise<string> {
  const res = await fetch(
    `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref)}`,
    {
      headers: { 'user-agent': 'video-director-studio', accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!res.ok) throw new Error(`GitHub ${res.status} ${repo}@${ref}`);
  const json = (await res.json()) as { sha?: string };
  if (!json.sha) throw new Error(`GitHub 未返回 sha：${repo}@${ref}`);
  return json.sha;
}

export async function syncSource(
  source: Source,
  opts: { force?: boolean } = {},
): Promise<{ sha: string; dir: string; reused: boolean }> {
  const ref = source.pin?.trim() || source.branch || 'main';
  const sha = source.pin?.trim() || (await resolveSha(source.repo, ref));
  const dir = sourceDir(source.id, sha);

  if (!opts.force && (await exists(path.join(dir, '.complete')))) {
    return { sha, dir, reused: true };
  }

  await fs.rm(dir, { recursive: true, force: true });
  await ensureDir(dir);

  const tarball = path.join(CACHE_DIR, 'sources', source.id, `${sha}.tar.gz`);
  await ensureDir(path.dirname(tarball));
  await download(`https://codeload.github.com/${source.repo}/tar.gz/${sha}`, tarball);

  const tarArgs =
    process.platform === 'win32'
      ? [
          '--force-local',
          '-xzf',
          tarball.replace(/\\/g, '/'),
          '-C',
          dir.replace(/\\/g, '/'),
          '--strip-components=1',
        ]
      : ['-xzf', tarball, '-C', dir, '--strip-components=1'];
  const extracted = await run('tar', tarArgs);
  if (extracted.code !== 0) {
    throw new Error(`解压失败：${extracted.stderr.slice(-500)}`);
  }
  await fs.writeFile(path.join(dir, '.complete'), sha);

  const lock = await loadLock();
  lock[source.id] = { repo: source.repo, ref, sha, syncedAt: new Date().toISOString() };
  await ensureDir(CACHE_DIR);
  await writeJson(LOCK_PATH, lock);

  return { sha, dir, reused: false };
}

export async function sourceStatus(source: Source): Promise<{
  locked?: LockEntry;
  remote?: string;
  error?: string;
}> {
  const lock = (await loadLock())[source.id];
  try {
    const remote = source.pin?.trim() || (await resolveSha(source.repo, source.branch || 'main'));
    return { locked: lock, remote };
  } catch (err) {
    return { locked: lock, error: err instanceof Error ? err.message : String(err) };
  }
}

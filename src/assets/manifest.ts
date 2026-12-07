import path from 'node:path';
import { readJson, writeJson, exists } from '../lib/fsx.js';

export type AssetKind = 'image' | 'audio' | 'video' | 'font' | 'voice';

export interface AssetRecord {
  id: string;
  path: string;
  kind: AssetKind;
  origin: string;
  license: string;
  fetchedAt: string;
}

export interface Manifest {
  schemaVersion: 1;
  assets: AssetRecord[];
}

const EMPTY: Manifest = { schemaVersion: 1, assets: [] };

export function manifestPath(projectDir: string): string {
  return path.join(projectDir, 'assets', 'manifest.json');
}

export async function loadManifest(projectDir: string): Promise<Manifest> {
  const file = manifestPath(projectDir);
  if (!(await exists(file))) return { ...EMPTY, assets: [] };
  const raw = await readJson<Manifest>(file);
  return { schemaVersion: 1, assets: raw.assets ?? [] };
}

export function upsertAssets(
  manifest: Manifest,
  incoming: Array<Omit<AssetRecord, 'fetchedAt'> & { fetchedAt?: string }>,
): Manifest {
  const byId = new Map(manifest.assets.map((a) => [a.id, a]));
  for (const item of incoming) {
    byId.set(item.id, {
      ...item,
      fetchedAt: item.fetchedAt ?? new Date().toISOString(),
    });
  }
  return { schemaVersion: 1, assets: [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)) };
}

export async function recordAssets(
  projectDir: string,
  incoming: Array<Omit<AssetRecord, 'fetchedAt'> & { fetchedAt?: string }>,
): Promise<Manifest> {
  const next = upsertAssets(await loadManifest(projectDir), incoming);
  await writeJson(manifestPath(projectDir), next);
  return next;
}

/** Assets whose license must be confirmed before publishing. */
export function unverifiedAssets(manifest: Manifest): AssetRecord[] {
  return manifest.assets.filter(
    (a) => a.license === 'unknown' || a.license === '' || a.license === 'user-provided',
  );
}

export function licenseTable(manifest: Manifest): string {
  const rows = manifest.assets.map(
    (a) => `| ${a.id} | ${a.kind} | ${a.origin} | ${a.license} |`,
  );
  return ['| 资产 | 类型 | 来源 | 许可 |', '| --- | --- | --- | --- |', ...rows].join('\n');
}

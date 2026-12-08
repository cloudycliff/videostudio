import path from 'node:path';
import { projectDir } from '../lib/paths.js';
import { readJson, writeJson } from '../lib/fsx.js';
import { computeApprovalHashes } from './hashes.js';
import { build } from './build.js';

interface RunProject {
  state: string;
  kit: { id: string };
  approval: { hashes: { brief: string; script: string; kit: string } } | null;
}

export async function runProject(
  slug: string,
  opts: { visual?: boolean; quality?: string; compliance?: boolean; safeZone?: boolean } = {},
): Promise<number> {
  const pdir = projectDir(slug);
  const file = path.join(pdir, 'project.json');
  const project = await readJson<RunProject>(file);

  if (project.state === 'BLOCKED') {
    console.error('[run] 合规阻断，先修改方案并重新 plan');
    return 4;
  }
  if (!project.approval) {
    console.error('[run] 尚未批准：先运行 `pnpm video approve ' + slug + '`');
    return 3;
  }

  const current = await computeApprovalHashes(pdir, project.kit.id);
  const approved = project.approval.hashes;
  const stale =
    approved.brief !== current.brief ||
    approved.script !== current.script ||
    approved.kit !== current.kit;
  if (stale) {
    project.state = 'STALE';
    await writeJson(file, project);
    console.error('[run] 审批已失效：brief / script / kit 发生变化，请重新 approve');
    return 6;
  }

  const result = await build(slug, {
    visual: opts.visual,
    quality: opts.quality,
    compliance: opts.compliance,
    safeZone: opts.safeZone,
  });
  if (result.complianceBlocked) {
    project.state = 'BLOCKED';
    await writeJson(file, project);
    console.error('[run] 成片合规检查存在阻断项，详见 reports/compliance-deliver.json');
    return 4;
  }
  project.state = 'DELIVERED';
  await writeJson(file, project);
  return 0;
}

import path from 'node:path';
import { projectDir } from '../lib/paths.js';
import { readJson, writeJson, exists } from '../lib/fsx.js';
import { computeApprovalHashes } from './hashes.js';

const APPROVABLE = new Set([
  'AWAITING_APPROVAL',
  'COMPLIANCE_CHECKED',
  'PLAN_READY',
  'STALE',
  'APPROVED',
]);

/** APPROVED is included so a changed kit/script can be re-bound without a failed run first. */
export function canApprove(state: string): boolean {
  return APPROVABLE.has(state);
}

export async function approve(slug: string): Promise<void> {
  const pdir = projectDir(slug);
  const file = path.join(pdir, 'project.json');
  if (!(await exists(file))) throw new Error(`project not found: ${slug}`);
  const project = await readJson<{
    state: string;
    kit: { id: string };
    approval: unknown;
  }>(file);

  if (!canApprove(project.state)) {
    throw new Error(`当前状态 ${project.state} 不可批准（需要 AWAITING_APPROVAL / STALE / APPROVED）`);
  }

  const reportPath = path.join(pdir, 'reports', 'compliance.json');
  if (await exists(reportPath)) {
    const report = await readJson<{ verdict: string }>(reportPath);
    if (report.verdict === 'block') {
      throw new Error('合规检查存在 block 项，不能批准；请先修改 script/props 后重新 plan');
    }
  }

  const hashes = await computeApprovalHashes(pdir, project.kit.id);
  project.approval = { at: new Date().toISOString(), by: 'local', hashes };
  project.state = 'APPROVED';
  await writeJson(file, project);

  console.log(`[approve] ${slug} -> APPROVED`);
  console.log(`  brief  ${hashes.brief.slice(0, 20)}…`);
  console.log(`  script ${hashes.script.slice(0, 20)}…`);
  console.log(`  kit    ${hashes.kit.slice(0, 20)}…`);
}

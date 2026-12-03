import path from 'node:path';
import { readText } from '../lib/fsx.js';
import { sha256 } from '../lib/hash.js';
import { loadKit } from '../kit/load.js';

export interface ApprovalHashes {
  brief: string;
  script: string;
  kit: string;
}

export async function computeApprovalHashes(
  projectDir: string,
  kitId: string,
): Promise<ApprovalHashes> {
  const brief = sha256(await readText(path.join(projectDir, 'brief.md')));
  const script = sha256(await readText(path.join(projectDir, 'script.json')));
  const kit = await loadKit(kitId);
  return { brief, script, kit: sha256(kit.tokensRaw) };
}

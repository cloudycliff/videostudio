import path from 'node:path';
import { ROOT } from '../lib/paths.js';
import { exists } from '../lib/fsx.js';
import { runOrThrow } from '../lib/exec.js';

export async function ensureAudio(
  projectDir: string,
  fps: number,
  bpm: number,
  lead = 0,
  tail = 0,
  configHash = '',
): Promise<string> {
  const script = path.join(ROOT, 'scripts', 'tts.py');
  const python = process.env.VDS_PYTHON ?? 'python';
  await runOrThrow(
    python,
    [
      script,
      '--project', projectDir,
      '--fps', String(fps),
      '--bpm', String(bpm),
      '--lead', String(lead),
      '--tail', String(tail),
      '--config-hash', configHash,
    ],
    { cwd: ROOT, verbose: true },
  );
  const meta = path.join(projectDir, 'audio', 'audio_meta.json');
  if (!(await exists(meta))) throw new Error(`audio_meta.json missing after TTS: ${meta}`);
  return meta;
}

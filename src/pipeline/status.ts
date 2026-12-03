import path from 'node:path';
import { projectDir } from '../lib/paths.js';
import { readJson, exists } from '../lib/fsx.js';

export async function status(slug: string): Promise<void> {
  const pdir = projectDir(slug);
  const projectPath = path.join(pdir, 'project.json');
  if (!(await exists(projectPath))) throw new Error(`project not found: ${slug}`);
  const project = await readJson<{
    state: string;
    kit: { id: string; version: string };
    fps: number;
    targetDurationS: number;
  }>(projectPath);

  const reportPath = path.join(pdir, 'reports', 'build.json');
  const report = (await exists(reportPath))
    ? await readJson<Record<string, unknown>>(reportPath)
    : null;
  const outFile = path.join(pdir, 'deliverables', 'video.mp4');

  console.log('');
  console.log(`  ${slug}`);
  console.log(`  state     ${project.state}`);
  console.log(`  kit       ${project.kit.id}@${project.kit.version}`);
  console.log(`  fps       ${project.fps}`);
  if (report) {
    console.log(`  duration  ${report.videoDurationS}s (audio ${report.audioDurationS}s)`);
    console.log(`  frames    ${report.frames}`);
    console.log(`  built     ${report.builtAt}`);
    console.log(`  input     ${String(report.inputHash).slice(0, 24)}…`);
  } else {
    console.log('  build     (not built)');
  }
  console.log(`  output    ${(await exists(outFile)) ? outFile : '(missing)'}`);
  console.log('');
}

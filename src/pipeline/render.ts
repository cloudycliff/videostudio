import path from 'node:path';
import { promises as fs } from 'node:fs';
import { ensureDir, writeText } from '../lib/fsx.js';
import { run, runOrThrow } from '../lib/exec.js';
import { HF_BIN } from '../lib/paths.js';

export async function renderComposition(
  compDir: string,
  outFile: string,
  quality: string,
  fps: number,
  verbose = true,
  workers?: number,
  resolution?: string | null,
): Promise<void> {
  await ensureDir(path.dirname(outFile));
  const args = [HF_BIN, 'render', compDir, '-o', outFile, '-q', quality, '-f', String(fps)];
  if (workers) args.push('-w', String(workers));
  if (resolution) args.push('--resolution', resolution);
  const res = await run(process.execPath, args, { cwd: compDir, verbose });
  if (res.code !== 0) {
    throw new Error(`hyperframes render failed (${res.code})\n${res.stderr.slice(-4000)}`);
  }
}

export async function concatClips(
  clips: string[],
  outFile: string,
  expectedDurationS: number,
  fps: number,
): Promise<void> {
  if (!clips.length) throw new Error('no scene clips to concat');
  await ensureDir(path.dirname(outFile));
  const list = path.join(path.dirname(outFile), 'concat.txt');
  const body =
    clips
      .map((c) => `file '${c.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
      .join('\n') + '\n';
  await writeText(list, body);

  const copy = await run(
    'ffmpeg',
    [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'concat', '-safe', '0', '-i', list,
      '-c', 'copy', '-movflags', '+faststart',
      outFile,
    ],
  );
  if (copy.code === 0) {
    const d = await probeDuration(outFile).catch(() => 0);
    if (Math.abs(d - expectedDurationS) <= 1.0) return;
  }

  await runOrThrow(
    'ffmpeg',
    [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'concat', '-safe', '0', '-i', list,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '16',
      '-pix_fmt', 'yuv420p', '-r', String(fps), '-movflags', '+faststart',
      outFile,
    ],
  );
}

export async function snapshotComposition(
  compDir: string,
  atSeconds: number,
  outDir: string,
): Promise<string> {
  await ensureDir(outDir);
  const res = await run(
    process.execPath,
    [HF_BIN, 'snapshot', compDir, '--at', atSeconds.toFixed(3), '-o', outDir, '--no-end'],
    { cwd: compDir, verbose: true },
  );
  if (res.code !== 0) {
    throw new Error(`hyperframes snapshot failed (${res.code})\n${res.stderr.slice(-3000)}`);
  }
  const files = await fs.readdir(outDir);
  const png = files.find((f) => f.endsWith('.png'));
  if (!png) throw new Error(`snapshot produced no png in ${outDir}`);
  return path.join(outDir, png);
}

export async function probeDuration(file: string): Promise<number> {
  const res = await runOrThrow('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=nw=1:nk=1',
    file,
  ]);
  return Number(res.stdout.trim());
}

export async function buildBgm(durationS: number, outFile: string): Promise<void> {
  await ensureDir(path.dirname(outFile));
  const d = durationS.toFixed(3);
  const fadeOut = Math.max(0, durationS - 3).toFixed(3);
  const filter = [
    '[0:a]volume=0.10[a0]',
    '[1:a]volume=0.08[a1]',
    '[2:a]volume=0.06[a2]',
    '[3:a]lowpass=f=500,volume=0.40[a3]',
    '[a0][a1][a2][a3]amix=inputs=4:duration=longest:normalize=0',
    'tremolo=f=0.12:d=0.3',
    'lowpass=f=1400',
    'aecho=0.8:0.5:90:0.2',
    'afade=t=in:st=0:d=2.5',
    `afade=t=out:st=${fadeOut}:d=3[a]`,
  ].join(',');
  await runOrThrow(
    'ffmpeg',
    [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', `sine=frequency=110:duration=${d}`,
      '-f', 'lavfi', '-i', `sine=frequency=130.81:duration=${d}`,
      '-f', 'lavfi', '-i', `sine=frequency=164.81:duration=${d}`,
      '-f', 'lavfi', '-i', `anoisesrc=color=pink:amplitude=0.03:duration=${d}`,
      '-filter_complex', filter,
      '-map', '[a]', '-ar', '48000', '-ac', '2',
      outFile,
    ],
  );
}

export async function buildBgmFromFile(
  input: string,
  durationS: number,
  outFile: string,
): Promise<void> {
  await ensureDir(path.dirname(outFile));
  const fadeOut = Math.max(0, durationS - 3).toFixed(3);
  await runOrThrow('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-stream_loop', '-1', '-i', input,
    '-t', durationS.toFixed(3),
    '-vn',
    '-af', `afade=t=in:st=0:d=2.5,afade=t=out:st=${fadeOut}:d=3`,
    '-ar', '48000', '-ac', '2',
    outFile,
  ]);
}

export async function mixAudio(
  voiceFile: string | null,
  bgmFile: string,
  outFile: string,
  bgmVolume: number,
): Promise<void> {
  await ensureDir(path.dirname(outFile));
  if (voiceFile) {
    const filter = [
      `[1:a]volume=${bgmVolume}[bg]`,
      '[bg][0:a]sidechaincompress=threshold=0.04:ratio=8:attack=20:release=260[duck]',
      '[0:a][duck]amix=inputs=2:duration=first:normalize=0[mix]',
      '[mix]loudnorm=I=-16:TP=-1.5:LRA=11[out]',
    ].join(';');
    await runOrThrow('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', voiceFile, '-i', bgmFile,
      '-filter_complex', filter,
      '-map', '[out]', '-ar', '48000', '-ac', '2',
      outFile,
    ]);
  } else {
    await runOrThrow('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', bgmFile,
      '-af', `volume=${bgmVolume},loudnorm=I=-16:TP=-1.5:LRA=11`,
      '-ar', '48000', '-ac', '2',
      outFile,
    ]);
  }
}

export async function muxVideo(videoFile: string, audioFile: string, outFile: string): Promise<void> {
  await ensureDir(path.dirname(outFile));
  await runOrThrow('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', videoFile, '-i', audioFile,
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
    '-shortest', '-movflags', '+faststart',
    outFile,
  ]);
}

export async function scaleVideo(
  input: string,
  outFile: string,
  width: number,
  height: number,
): Promise<void> {
  await ensureDir(path.dirname(outFile));
  await runOrThrow('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', input,
    '-vf', `scale=${width}:${height}:flags=lanczos`,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '16',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    outFile,
  ]);
}

export async function tagAigc(file: string, label: string): Promise<void> {
  const tmp = file.replace(/\.mp4$/i, '.tagged.mp4');
  await runOrThrow('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', file,
    '-c', 'copy',
    '-metadata', `comment=${label}`,
    '-metadata', `title=${label}`,
    tmp,
  ]);
  await fs.rename(tmp, file);
}

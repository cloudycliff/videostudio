import type { AudioLine, AudioMeta, StoryboardScene } from './build.js';

export interface Timing {
  scene: StoryboardScene;
  start: number;
  duration: number;
}

export function computeTimings(scenes: StoryboardScene[], audio: AudioMeta): Timing[] {
  const lineMap = new Map(audio.lines.map((l) => [l.id, l]));
  const timings = scenes.map((scene) => {
    const lines = scene.lineIds.map((id) => lineMap.get(id)).filter(Boolean) as AudioLine[];
    if (!lines.length) throw new Error(`scene ${scene.id} has no matching audio lines`);
    const start = Math.min(...lines.map((l) => l.startS));
    const end = Math.max(...lines.map((l) => l.endS));
    return { scene, start, duration: Math.max(0.8, end - start) };
  });
  for (let i = 0; i < timings.length; i++) {
    const nextStart = i + 1 < timings.length ? timings[i + 1].start : audio.durationS;
    timings[i].duration = Math.max(0.8, nextStart - timings[i].start);
  }
  return timings;
}

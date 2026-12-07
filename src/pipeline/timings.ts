import type { AudioMeta, StoryboardScene } from './build.js';

export interface Timing {
  scene: StoryboardScene;
  start: number;
  duration: number;
}

function isBrand(scene: StoryboardScene): boolean {
  return scene.component === 'brand' || scene.lineIds.length === 0;
}

export function computeTimings(scenes: StoryboardScene[], audio: AudioMeta): Timing[] {
  const lineMap = new Map(audio.lines.map((l) => [l.id, l]));
  const intro = scenes.find((s) => isBrand(s) && s.props.placement === 'intro');
  const outro = scenes.find((s) => isBrand(s) && s.props.placement === 'outro');
  const normals = scenes.filter((s) => !isBrand(s));

  const introDur = intro ? Number(intro.props.durationS ?? 0) : 0;
  const outroDur = outro ? Number(outro.props.durationS ?? 0) : 0;

  const normalTimings: Timing[] = normals.map((scene) => {
    const lines = scene.lineIds.map((id) => lineMap.get(id)).filter(Boolean);
    if (!lines.length) throw new Error(`scene ${scene.id} has no matching audio lines`);
    const start = Math.min(...lines.map((l) => l!.startS));
    const end = Math.max(...lines.map((l) => l!.endS));
    return { scene, start, duration: Math.max(0.8, end - start) };
  });

  for (let i = 0; i < normalTimings.length; i++) {
    const nextStart =
      i + 1 < normalTimings.length
        ? normalTimings[i + 1].start
        : Math.max(normalTimings[i].start + 0.8, audio.durationS - outroDur);
    normalTimings[i].duration = Math.max(0.8, nextStart - normalTimings[i].start);
  }

  const result: Timing[] = [];
  if (intro) result.push({ scene: intro, start: 0, duration: introDur });
  result.push(...normalTimings);
  if (outro) {
    result.push({
      scene: outro,
      start: Math.max(0, audio.durationS - outroDur),
      duration: outroDur,
    });
  }
  return result;
}

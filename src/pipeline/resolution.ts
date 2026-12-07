export type Resolution = '1080p' | '1440p' | '4k';

export const RESOLUTIONS: Resolution[] = ['1080p', '1440p', '4k'];

/** Final output dimensions per aspect ratio and resolution. */
const OUTPUT: Record<string, Partial<Record<Resolution, [number, number]>>> = {
  '16:9': { '1080p': [1920, 1080], '1440p': [2560, 1440], '4k': [3840, 2160] },
  '9:16': { '1080p': [1080, 1920], '1440p': [1440, 2560], '4k': [2160, 3840] },
  '1:1': { '1080p': [1080, 1080], '1440p': [1440, 1440], '4k': [2160, 2160] },
  // 3:4 has no HyperFrames preset; only the base canvas is supported.
  '3:4': { '1080p': [1080, 1440] },
};

/** HyperFrames preset used for rendering. 1440p supersamples at 4K, then downscales. */
const RENDER_PRESET: Record<string, Partial<Record<Resolution, string>>> = {
  '16:9': { '1080p': 'landscape', '1440p': 'landscape-4k', '4k': 'landscape-4k' },
  '9:16': { '1080p': 'portrait', '1440p': 'portrait-4k', '4k': 'portrait-4k' },
  '1:1': { '1080p': 'square', '1440p': 'square-4k', '4k': 'square-4k' },
  '3:4': {},
};

export function outputSize(aspectRatio: string, resolution: Resolution): [number, number] | null {
  return OUTPUT[aspectRatio]?.[resolution] ?? null;
}

export function renderPreset(aspectRatio: string, resolution: Resolution): string | null {
  return RENDER_PRESET[aspectRatio]?.[resolution] ?? null;
}

/** True when the render is larger than the requested output and needs a final scale. */
export function needsDownscale(aspectRatio: string, resolution: Resolution): boolean {
  return resolution === '1440p' && outputSize(aspectRatio, resolution) !== null;
}

export function isResolution(value: string): value is Resolution {
  return (RESOLUTIONS as string[]).includes(value);
}

import type { StoryboardScene } from './build.js';
import type { Brand } from '../brand/config.js';

export interface BrandRender {
  brand: Brand;
  logoRel: string | null;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function brandScenes(brand: Brand): StoryboardScene[] {
  const scenes: StoryboardScene[] = [];
  if (brand.intro.enabled) {
    scenes.push({
      id: 'B01',
      component: 'brand',
      lineIds: [],
      props: {
        placement: 'intro',
        durationS: brand.intro.durationS,
        name: brand.name,
        tagline: brand.intro.tagline ?? '',
      },
    });
  }
  return scenes;
}

export function brandOutroScene(brand: Brand): StoryboardScene | null {
  if (!brand.outro.enabled) return null;
  return {
    id: 'B99',
    component: 'brand',
    lineIds: [],
    props: {
      placement: 'outro',
      durationS: brand.outro.durationS,
      name: brand.name,
      tagline: brand.outro.tagline ?? '',
    },
  };
}

export function injectBrandScenes(scenes: StoryboardScene[], brand: Brand | null): StoryboardScene[] {
  if (!brand) return scenes;
  const intro = brandScenes(brand);
  const outro = brandOutroScene(brand);
  return [...intro, ...scenes, ...(outro ? [outro] : [])];
}

export function brandSceneHtml(scene: StoryboardScene, info: BrandRender | null): string {
  const name = String(scene.props.name ?? info?.brand.name ?? '');
  const tagline = String(scene.props.tagline ?? '');
  const logo = info?.logoRel
    ? `<img class="brand-logo anim" src="${esc(info.logoRel)}" alt="" />`
    : '';
  return [
    '<div class="brand-scene">',
    logo,
    `<div class="brand-name anim">${esc(name)}</div>`,
    tagline ? `<div class="brand-tagline anim">${esc(tagline)}</div>` : '',
    '</div>',
  ].join('\n');
}

export function watermarkHtml(info: BrandRender | null): string {
  if (!info || !info.brand.watermark.enabled || !info.logoRel) return '';
  const w = info.brand.watermark;
  const pos: Record<string, string> = {
    'top-left': `left:${w.marginPct}%;top:${w.marginPct}%;`,
    'top-right': `right:${w.marginPct}%;top:${w.marginPct}%;`,
    'bottom-left': `left:${w.marginPct}%;bottom:${w.marginPct}%;`,
    'bottom-right': `right:${w.marginPct}%;bottom:${w.marginPct}%;`,
  };
  return `<img class="brand-mark" src="${esc(info.logoRel)}" alt="" style="width:${w.widthPct}%;opacity:${w.opacity};${pos[w.position]}" />`;
}

export const BRAND_CSS = `
/* ---------- brand ---------- */
.brand-scene {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-24);
  padding: var(--pad-x, 128px);
  text-align: center;
}

.brand-logo {
  width: 26%;
  max-width: 360px;
  height: auto;
}

.brand-name {
  font-family: var(--font-display);
  font-size: var(--fs-h2);
  font-weight: 700;
  letter-spacing: var(--ls-display);
}

.brand-tagline {
  font-size: var(--fs-body);
  color: var(--color-text-muted);
}

.brand-mark {
  position: absolute;
  z-index: 6;
  height: auto;
  pointer-events: none;
  object-fit: contain;
}
`;

import test from 'node:test';
import assert from 'node:assert/strict';
import { injectBrandScenes, watermarkHtml, brandScenes, brandOutroScene } from '../src/pipeline/brand.js';
import type { Brand } from '../src/brand/config.js';
import { computeTimings } from '../src/pipeline/timings.js';
import type { AudioMeta, StoryboardScene } from '../src/pipeline/build.js';

const brand: Brand = {
  schemaVersion: 1,
  name: '我的频道',
  logo: 'brand/logo.svg',
  intro: { enabled: true, durationS: 2.5, tagline: '每周一个问题' },
  outro: { enabled: true, durationS: 3, tagline: '下期见' },
  watermark: { enabled: true, position: 'top-right', widthPct: 12, opacity: 0.85, marginPct: 4 },
  dir: '/tmp/brand',
};

const scene = (id: string, lineIds: string[]): StoryboardScene => ({
  id,
  component: 'title',
  lineIds,
  props: { kicker: 'K', title: 'T' },
});

const audio: AudioMeta = {
  schemaVersion: 1,
  fps: 30,
  durationS: 20,
  voice: { provider: 'test', voice: '', rate: '' },
  lines: [
    { id: 'L01', text: 'a', startS: 2.5, endS: 6, pauseAfterS: 0.3, words: [] },
    { id: 'L02', text: 'b', startS: 6.3, endS: 10, pauseAfterS: 0.3, words: [] },
  ],
  beats: { bpm: 90, gridS: 0.6667, downbeats: [], source: 'bpm-constant' },
};

test('brand scenes wrap the content in intro/outro order', () => {
  const result = injectBrandScenes([scene('S01', ['L01']), scene('S02', ['L02'])], brand);
  assert.deepEqual(result.map((s) => s.id), ['B01', 'S01', 'S02', 'B99']);
});

test('brand scenes can be disabled', () => {
  const off = { ...brand, intro: { ...brand.intro, enabled: false }, outro: { ...brand.outro, enabled: false } };
  const result = injectBrandScenes([scene('S01', ['L01'])], off);
  assert.deepEqual(result.map((s) => s.id), ['S01']);
});

test('timings place intro at 0 and outro at the tail', () => {
  const scenes = injectBrandScenes([scene('S01', ['L01']), scene('S02', ['L02'])], brand);
  const timings = computeTimings(scenes, audio);
  assert.equal(timings[0].start, 0);
  assert.equal(timings[0].duration, 2.5);
  const outro = timings[timings.length - 1];
  assert.equal(outro.start, 17);
  assert.equal(outro.duration, 3);
});

test('watermark renders position and size from config', () => {
  const html = watermarkHtml({ brand, logoRel: 'assets/logo.svg' });
  assert.match(html, /right:4%/);
  assert.match(html, /width:12%/);
  assert.match(html, /assets\/logo\.svg/);
});

test('watermark is omitted without a logo', () => {
  assert.equal(watermarkHtml({ brand, logoRel: null }), '');
});

test('brandScenes honours disabled intro', () => {
  assert.equal(brandScenes({ ...brand, intro: { ...brand.intro, enabled: false } }).length, 0);
  assert.equal(brandOutroScene({ ...brand, outro: { ...brand.outro, enabled: false } }), null);
});

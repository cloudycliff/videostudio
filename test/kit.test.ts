import test from 'node:test';
import assert from 'node:assert/strict';
import { lintKit, loadKit, tokensToCss, captionSafeZoneExempt } from '../src/kit/load.js';

test('curated kit passes lint', async () => {
  const issues = await lintKit('tech-editorial-dark');
  assert.deepEqual(issues, []);
});

test('tokens project into css variables', async () => {
  const kit = await loadKit('tech-editorial-dark');
  const css = tokensToCss(kit.tokens);
  assert.match(css, /--color-accent: #3DDC97;/);
  assert.match(css, /--color-text-muted: #8593A6;/);
  assert.match(css, /--fs-h1: 92px;/);
  assert.match(css, /--caption-bottom: 9%;/);
});

test('kit metadata declares the hyperframes engine', async () => {
  const kit = await loadKit('tech-editorial-dark');
  assert.equal(kit.meta.engine, 'hyperframes');
  assert.equal(kit.meta.tier, 'curated');
  assert.ok(kit.meta.aspectRatios.includes('16:9'));
});

test('vertical profiles configure captions; 16:9 stays checked', async () => {
  const anatomy = await loadKit('anatomy-isometric');
  assert.equal(captionSafeZoneExempt(anatomy.tokens, '9:16'), true);
  assert.equal(captionSafeZoneExempt(anatomy.tokens, '16:9'), false);

  const lineart = await loadKit('lineart-whiteboard');
  assert.equal(captionSafeZoneExempt(lineart.tokens, '9:16'), true);
  assert.equal(captionSafeZoneExempt(lineart.tokens, '16:9'), false);
  assert.equal(captionSafeZoneExempt(lineart.tokens, '1:1'), true);
  assert.equal(captionSafeZoneExempt(lineart.tokens, '3:4'), true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { loadKit } from '../src/kit/load.js';
import { mergeProfile } from '../src/pipeline/distill.js';

test('profile colors override only known token keys', async () => {
  const kit = await loadKit('tech-editorial-dark');
  const merged = mergeProfile(
    kit.tokens,
    {
      name: 'test',
      description: 'test',
      colors: { bg: '#112233', accent: '#AABBCC', unknown: '#FFFFFF' },
    },
    'test-kit',
  );
  assert.equal(merged.color.bg, '#112233');
  assert.equal(merged.color.accent, '#AABBCC');
  assert.equal(merged.kitId, 'test-kit');
  assert.equal((merged.color as Record<string, string>).unknown, undefined);
});

test('profile leaves untouched colors intact', async () => {
  const kit = await loadKit('warm-paper-desk');
  const merged = mergeProfile(
    kit.tokens,
    { name: 'test', description: 'test', colors: { accent: '#000000' } },
    'test-kit',
  );
  assert.equal(merged.color.accent, '#000000');
  assert.equal(merged.color.bg, kit.tokens.color.bg);
});

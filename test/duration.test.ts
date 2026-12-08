import test from 'node:test';
import assert from 'node:assert/strict';
import { charsBudget, estimateContentSeconds } from '../src/pipeline/duration.js';

test('estimates spoken seconds from characters and pauses', () => {
  const s = estimateContentSeconds([
    { text: '一二三四五六七八九', pauseAfterS: 0.3 },
    { text: '一二三四五六七八九', pauseAfterS: 0.3 },
  ]);
  assert.ok(s > 4 && s < 6);
});

test('budget leaves a margin under the target seconds', () => {
  assert.ok(charsBudget(40) < 40 * 4.5);
  assert.ok(charsBudget(40) > 150);
});

test('empty input still has the trailing pause', () => {
  assert.equal(estimateContentSeconds([]), 0.4);
});

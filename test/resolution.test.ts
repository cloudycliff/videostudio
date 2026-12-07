import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isResolution,
  needsDownscale,
  outputSize,
  renderPreset,
} from '../src/pipeline/resolution.js';

test('output sizes per aspect and resolution', () => {
  assert.deepEqual(outputSize('16:9', '1080p'), [1920, 1080]);
  assert.deepEqual(outputSize('16:9', '1440p'), [2560, 1440]);
  assert.deepEqual(outputSize('1:1', '4k'), [2160, 2160]);
  assert.deepEqual(outputSize('9:16', '1440p'), [1440, 2560]);
});

test('1440p renders at 4K and downscales', () => {
  assert.equal(renderPreset('16:9', '1440p'), 'landscape-4k');
  assert.equal(needsDownscale('16:9', '1440p'), true);
  assert.equal(renderPreset('16:9', '4k'), 'landscape-4k');
  assert.equal(needsDownscale('16:9', '4k'), false);
});

test('1080p uses the base canvas preset', () => {
  assert.equal(renderPreset('1:1', '1080p'), 'square');
  assert.equal(needsDownscale('1:1', '1080p'), false);
});

test('3:4 only supports the base canvas', () => {
  assert.equal(renderPreset('3:4', '4k'), null);
  assert.equal(outputSize('3:4', '1440p'), null);
  assert.deepEqual(outputSize('3:4', '1080p'), [1080, 1440]);
});

test('rejects unknown resolution strings', () => {
  assert.equal(isResolution('8k'), false);
  assert.equal(isResolution('1440p'), true);
});

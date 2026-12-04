import test from 'node:test';
import assert from 'node:assert/strict';
import { xstackLayout } from '../src/pipeline/explore.js';

test('1 image sits at the origin', () => {
  assert.equal(xstackLayout(1), '0_0');
});

test('2 images sit side by side', () => {
  assert.equal(xstackLayout(2), '0_0|w0_0');
});

test('4 images form a 2x2 grid', () => {
  assert.equal(xstackLayout(4), '0_0|w0_0|0_h0|w0_h0');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { upsertAssets, unverifiedAssets, licenseTable, type Manifest } from '../src/assets/manifest.js';

const base: Manifest = { schemaVersion: 1, assets: [] };

test('assets are deduplicated by id and updated in place', () => {
  const first = upsertAssets(base, [
    { id: 'logo', path: 'brand/logo.svg', kind: 'image', origin: 'brand', license: 'internal' },
  ]);
  const second = upsertAssets(first, [
    { id: 'logo', path: 'brand/logo.svg', kind: 'image', origin: 'brand', license: 'CC0' },
  ]);
  assert.equal(second.assets.length, 1);
  assert.equal(second.assets[0].license, 'CC0');
  assert.ok(second.assets[0].fetchedAt);
});

test('user-provided and unknown licenses need confirmation', () => {
  const m = upsertAssets(base, [
    { id: 'bgm', path: 'x.wav', kind: 'audio', origin: 'user', license: 'user-provided' },
    { id: 'logo', path: 'l.svg', kind: 'image', origin: 'brand', license: 'internal' },
    { id: 'x', path: 'x', kind: 'image', origin: '?', license: 'unknown' },
  ]);
  assert.deepEqual(unverifiedAssets(m).map((a) => a.id), ['bgm', 'x']);
});

test('license table renders every asset', () => {
  const m = upsertAssets(base, [
    { id: 'logo', path: 'l.svg', kind: 'image', origin: 'brand', license: 'internal' },
  ]);
  const table = licenseTable(m);
  assert.match(table, /\| logo \| image \| brand \| internal \|/);
});

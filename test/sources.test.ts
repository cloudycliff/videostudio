import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSources, sourceDir } from '../src/sources/registry.js';

test('parses sources with defaults', () => {
  const sources = parseSources({
    sources: [{ id: 'a', repo: 'owner/repo' }],
  });
  assert.equal(sources[0].branch, 'main');
  assert.equal(sources[0].enabled, true);
});

test('rejects duplicate ids', () => {
  assert.throws(
    () => parseSources({ sources: [{ id: 'a', repo: 'o/r' }, { id: 'a', repo: 'o/r2' }] }),
    /重复/,
  );
});

test('rejects a repo without owner', () => {
  assert.throws(() => parseSources({ sources: [{ id: 'a', repo: 'repo' }] }), /owner\/name/);
});

test('cache path is keyed by id and sha', () => {
  assert.match(sourceDir('a', 'abc').replace(/\\/g, '/'), /\.cache\/sources\/a\/abc$/);
});

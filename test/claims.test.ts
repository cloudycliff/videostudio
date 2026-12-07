import test from 'node:test';
import assert from 'node:assert/strict';
import { claimsMarkdown, riskyClaims, type Claims } from '../src/pipeline/claims.js';

const claims: Claims = {
  claims: [
    { text: '呼噜频率约 25–150 赫兹', kind: 'number', basis: ['兽医学资料'], risk: 'ok' },
    { text: '低频震动有助于骨骼修复', kind: 'causal', basis: [], risk: 'unsourced' },
  ],
};

test('renders a table with kind, basis, and risk', () => {
  const md = claimsMarkdown(claims);
  assert.match(md, /数字/);
  assert.match(md, /25–150 赫兹/);
  assert.match(md, /\| 类型 \| 断言 \| 依据 \| 风险 \|/);
  assert.match(md, /\| 数字 \| .* \| 兽医学资料 \| ok \|/);
});

test('counts claims that need confirmation', () => {
  assert.equal(riskyClaims(claims), 1);
});

test('empty claims render a clear message', () => {
  assert.match(claimsMarkdown({ claims: [] }), /未发现/);
});

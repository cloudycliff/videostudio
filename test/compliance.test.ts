import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRules, scanText, verdictOf } from '../src/compliance/scan.js';

test('financial guarantees are blocked', async () => {
  const { rules } = await loadRules();
  const findings = scanText('这个产品保本无风险，年化收益很高', 'script', 'L01', rules);
  assert.ok(findings.some((f) => f.ruleId === 'FIN-GUARANTEE' && f.severity === 'block'));
  assert.equal(verdictOf(findings), 'block');
});

test('education result promises are blocked', async () => {
  const { rules } = await loadRules();
  const findings = scanText('报名这个班，包过包就业', 'script', 'L02', rules);
  assert.ok(findings.some((f) => f.ruleId === 'EDU-GUARANTEE'));
  assert.equal(verdictOf(findings), 'block');
});

test('ordinal words do not trip the absolute-language rule', async () => {
  const { rules } = await loadRules();
  const findings = scanText('第一步先写下关键词，最后再回忆一次', 'script', 'L03', rules);
  assert.equal(findings.filter((f) => f.ruleId === 'AD-LAW-EXTREME').length, 0);
  assert.equal(verdictOf(findings), 'pass');
});

test('clean factual copy passes', async () => {
  const { rules } = await loadRules();
  const findings = scanText('空气分子把短波长的蓝光散射到各个方向', 'script', 'L04', rules);
  assert.equal(verdictOf(findings), 'pass');
});

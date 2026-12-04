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

test('platform overlays add stricter rules', async () => {
  const generic = await loadRules('generic');
  const douyin = await loadRules('douyin');
  const text = '想要资料可以扫码加微信';
  assert.equal(
    scanText(text, 'script', 'L01', generic.rules).some((f) => f.severity === 'block'),
    false,
  );
  assert.ok(
    scanText(text, 'script', 'L01', douyin.rules).some(
      (f) => f.ruleId === 'DY-OFFSITE' && f.severity === 'block',
    ),
  );
  assert.match(douyin.ruleset, /douyin/);
});

test('unknown platforms fall back to the base ruleset', async () => {
  const generic = await loadRules('generic');
  const youtube = await loadRules('youtube');
  assert.equal(youtube.ruleset, generic.ruleset);
  assert.equal(youtube.rules.length, generic.rules.length);
});


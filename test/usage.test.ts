import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, type UsageEntry } from '../src/llm/usage.js';

const entry = (purpose: string, input: number, output: number, cost: number | null): UsageEntry => ({
  at: '2026-01-01T00:00:00.000Z',
  purpose,
  model: 'm',
  protocol: 'openai',
  input,
  output,
  costUsd: cost,
  latencyMs: 100,
});

test('summarizes calls, tokens and cost', () => {
  const s = summarize([entry('plan', 10, 5, 0.001), entry('plan', 20, 5, 0.002)]);
  assert.equal(s.calls, 2);
  assert.equal(s.input, 30);
  assert.equal(s.output, 10);
  assert.equal(Number(s.costUsd.toFixed(4)), 0.003);
  assert.equal(s.byPurpose.plan.calls, 2);
});

test('missing cost counts as zero but keeps the call', () => {
  const s = summarize([entry('plan', 10, 5, null)]);
  assert.equal(s.calls, 1);
  assert.equal(s.costUsd, 0);
});

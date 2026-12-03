import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLlmConfig } from '../src/llm/config.js';
import { costFor, type PricingTable } from '../src/llm/pricing.js';

const cfg = parseLlmConfig({
  protocol: 'openai',
  baseUrl: 'https://relay.example/v1',
  apiKey: 'sk-test',
  models: { planner: 'm' },
})!;

const table: PricingTable = {
  fetchedAt: 0,
  groupRatio: { personal: 1 },
  models: { m: { modelRatio: 1, completionRatio: 5, modelPrice: 0 } },
};

test('costs input at model_ratio and output at ratio * completion_ratio', () => {
  const cost = costFor(table, cfg, 'm', 14, 4);
  assert.equal(cost, (14 + 4 * 5) / 500_000);
});

test('manual per-million overrides win over the relay table', () => {
  const manual = parseLlmConfig({
    protocol: 'openai',
    baseUrl: 'https://relay.example/v1',
    apiKey: 'sk-test',
    models: { planner: 'm' },
    pricing: { models: { m: { inputPerMTok: 2, outputPerMTok: 10 } } },
  })!;
  assert.equal(costFor(table, manual, 'm', 1_000_000, 1_000_000), 12);
});

test('unknown model returns null instead of a wrong number', () => {
  assert.equal(costFor(table, cfg, 'nope', 10, 10), null);
});

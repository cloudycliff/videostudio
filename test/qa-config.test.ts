import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLlmConfig } from '../src/llm/config.js';

const base = {
  protocol: 'openai',
  baseUrl: 'https://relay.example/v1',
  apiKey: 'sk-test',
  models: { planner: 'm' },
};

test('visual QA is on by default with 4 frames', () => {
  const cfg = parseLlmConfig(base);
  assert.equal(cfg?.qa.visual, true);
  assert.equal(cfg?.qa.maxFrames, 4);
});

test('visual QA can be disabled and capped', () => {
  const cfg = parseLlmConfig({ ...base, qa: { visual: false, maxFrames: 4 } });
  assert.equal(cfg?.qa.visual, false);
  assert.equal(cfg?.qa.maxFrames, 4);
});

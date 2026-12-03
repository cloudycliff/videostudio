import test from 'node:test';
import assert from 'node:assert/strict';
import { maskKey, parseLlmConfig } from '../src/llm/config.js';

const base = {
  protocol: 'openai',
  baseUrl: 'https://relay.example.com/v1',
  apiKey: 'sk-abcdef123456',
  models: { planner: 'claude-opus-5.5' },
};

test('parses a minimal config and defaults sub-models to planner', () => {
  const cfg = parseLlmConfig(base);
  assert.ok(cfg);
  assert.equal(cfg.protocol, 'openai');
  assert.equal(cfg.models.coder, 'claude-opus-5.5');
  assert.equal(cfg.models.vision, 'claude-opus-5.5');
});

test('accepts the anthropic protocol', () => {
  const cfg = parseLlmConfig({ ...base, protocol: 'anthropic' });
  assert.equal(cfg?.protocol, 'anthropic');
});

test('rejects missing apiKey', () => {
  assert.equal(parseLlmConfig({ ...base, apiKey: '' }), null);
});

test('rejects a non-http baseUrl', () => {
  assert.equal(parseLlmConfig({ ...base, baseUrl: 'relay.example.com' }), null);
});

test('strips trailing slashes from baseUrl', () => {
  const cfg = parseLlmConfig({ ...base, baseUrl: 'https://relay.example.com/v1///' });
  assert.equal(cfg?.baseUrl, 'https://relay.example.com/v1');
});

test('applies request and budget defaults', () => {
  const cfg = parseLlmConfig(base);
  assert.equal(cfg?.request.concurrency, 3);
  assert.equal(cfg?.budget.tokensPerProject, 300000);
});

test('masks keys without exposing the middle', () => {
  assert.equal(maskKey('sk-abcdef123456'), 'sk-…56');
  assert.equal(maskKey('short'), '***');
});

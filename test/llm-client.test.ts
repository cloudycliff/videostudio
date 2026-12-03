import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAnthropicBody, buildOpenAiBody } from '../src/llm/client.js';

const messages = [
  { role: 'system' as const, content: 'be brief' },
  { role: 'user' as const, content: 'hello' },
];

test('openai body keeps system as a message', () => {
  const body = buildOpenAiBody('m', messages, 32, 0);
  assert.equal(body.model, 'm');
  assert.equal(body.max_tokens, 32);
  assert.deepEqual(body.messages, messages);
});

test('anthropic body lifts system out of messages', () => {
  const body = buildAnthropicBody('m', messages, 32, 0) as any;
  assert.equal(body.system, 'be brief');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'hello' }]);
});

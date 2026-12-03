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

test('openai body maps image parts to data URLs', () => {
  const body = buildOpenAiBody(
    'm',
    [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'look' },
          { type: 'image', mediaType: 'image/jpeg', base64: 'AAA' },
        ],
      },
    ],
    32,
    0,
  ) as any;
  assert.deepEqual(body.messages[0].content[1], {
    type: 'image_url',
    image_url: { url: 'data:image/jpeg;base64,AAA' },
  });
});

test('anthropic body maps image parts to base64 blocks', () => {
  const body = buildAnthropicBody(
    'm',
    [
      {
        role: 'user',
        content: [{ type: 'image', mediaType: 'image/jpeg', base64: 'AAA' }],
      },
    ],
    32,
    0,
  ) as any;
  assert.deepEqual(body.messages[0].content[0], {
    type: 'image',
    source: { type: 'base64', media_type: 'image/jpeg', data: 'AAA' },
  });
});

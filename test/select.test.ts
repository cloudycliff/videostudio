import test from 'node:test';
import assert from 'node:assert/strict';
import { listKits, pickKit } from '../src/kit/select.js';

const base = { aspectRatio: '16:9', language: 'zh', voiceover: true };

test('tech topics route to tech-editorial-dark', async () => {
  const pick = pickKit(await listKits(), {
    ...base,
    topic: 'Transformer 注意力机制的原理',
    brief: '解释 Q、K、V 和 softmax',
  });
  assert.equal(pick.kit.meta.id, 'tech-editorial-dark');
  assert.ok(pick.score > 0);
});

test('learning and note topics route to warm-paper-desk', async () => {
  const pick = pickKit(await listKits(), {
    ...base,
    topic: '为什么手写笔记更容易记住',
    brief: '讲学习方法与记忆效率',
  });
  assert.equal(pick.kit.meta.id, 'warm-paper-desk');
});

test('topical keywords beat structural ones on a tie', async () => {
  const pick = pickKit(await listKits(), {
    ...base,
    topic: '大模型是如何理解一句话并给出答案的？',
    brief: '',
  });
  assert.equal(pick.kit.meta.id, 'tech-editorial-dark');
});

test('an explicit kit always wins', async () => {
  const pick = pickKit(await listKits(), {
    ...base,
    kitId: 'warm-paper-desk',
    topic: 'Transformer 注意力机制',
    brief: '',
  });
  assert.equal(pick.kit.meta.id, 'warm-paper-desk');
  assert.deepEqual(pick.reasons, ['显式指定']);
});

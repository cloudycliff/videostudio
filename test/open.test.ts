import test from 'node:test';
import assert from 'node:assert/strict';
import { markdownToHtml } from '../src/pipeline/open.js';

test('renders headings, lists and bold', () => {
  const html = markdownToHtml('# 标题\n\n- 第一条\n- **重点**\n');
  assert.match(html, /<h1>标题<\/h1>/);
  assert.match(html, /<ul>\n<li>第一条<\/li>/);
  assert.match(html, /<strong>重点<\/strong>/);
});

test('renders tables and skips separator rows', () => {
  const html = markdownToHtml('| 行 | 台词 |\n| --- | --- |\n| L01 | 你好 |\n');
  assert.match(html, /<table><tbody>/);
  assert.match(html, /<th>行<\/th><th>台词<\/th>/);
  assert.match(html, /<td>L01<\/td><td>你好<\/td>/);
  assert.equal(html.includes('<td>---</td>'), false);
});

test('renders images and escapes html', () => {
  const html = markdownToHtml('![帧](../boards/keyframe-01.png)\n\n<script>x</script>');
  assert.match(html, /<img alt="帧" src="\.\.\/boards\/keyframe-01\.png" \/>/);
  assert.match(html, /&lt;script&gt;/);
});

import { z } from 'zod';
import { extractJson } from '../llm/json.js';
import type { ChatResult, LlmClient } from '../llm/client.js';
import type { StoryboardScene } from './build.js';

export interface RevisionOutcome {
  props: Record<string, unknown>;
  result: ChatResult;
}

const PROPS = z.record(z.string(), z.unknown());

/**
 * Ask the model to fix one scene's props in response to a visual QA issue.
 * The component identity and the narration stay fixed; only layout props move.
 */
export async function reviseSceneProps(
  client: LlmClient,
  model: string,
  scene: StoryboardScene,
  issue: string,
  componentSchema: Record<string, { description?: string; props: Record<string, string> }>,
): Promise<RevisionOutcome> {
  const schema = componentSchema[scene.component];
  const prompt = [
    `场景 ${scene.id} 使用组件 \`${scene.component}\`，视觉检查发现以下问题：`,
    issue,
    '',
    '当前 props：',
    JSON.stringify(scene.props, null, 2),
    '',
    schema
      ? `该组件允许的 props：\n${JSON.stringify(schema.props, null, 2)}`
      : '保持组件现有字段结构，只调整取值。',
    '',
    '请修改 props 以解决问题，同时保持内容含义不变：',
    '- 不要更换组件类型；不要增加未声明的字段。',
    '- 文字长度遵守字段约束；不要引入新的文案主张。',
    '- 只输出 JSON：{"props":{...}}，不要解释。',
  ].join('\n');

  const result = await client.chat(
    [
      { role: 'system', content: '你是视觉排版编辑，只输出严格 JSON。' },
      { role: 'user', content: prompt },
    ],
    { model, maxTokens: 2048, temperature: 0.2 },
  );

  const parsed = z.object({ props: PROPS }).parse(extractJson(result.text));
  return { props: parsed.props, result };
}

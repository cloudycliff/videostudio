import { z } from 'zod';
import { extractJson } from '../llm/json.js';
import type { ChatResult, LlmClient } from '../llm/client.js';

const ClaimSchema = z.object({
  claims: z
    .array(
      z.object({
        text: z.string().min(1).max(80),
        kind: z.enum(['number', 'causal', 'conclusion']),
        basis: z.array(z.string().max(80)).max(3).default([]),
        risk: z.enum(['ok', 'weak', 'unsourced']).default('unsourced'),
      }),
    )
    .max(20),
});

export type Claims = z.infer<typeof ClaimSchema>;

const PROMPT = [
  '你是事实核查编辑。下面是视频台词，请抽取其中的事实性断言：具体数字、因果关系、结论性判断。',
  '只列需要核实的内容，观点和修辞不用列。',
  '对每条给出：kind（number/causal/conclusion）、basis（你能想到的依据或来源，最多 3 条；不确定就留空）、risk（ok/weak/unsourced）。',
  '只输出 JSON：{"claims":[{"text":"...","kind":"number","basis":["..."],"risk":"weak"}]}',
  '没有事实性断言时输出 {"claims":[]}。不要解释。',
].join('\n');

export async function extractClaims(
  client: LlmClient,
  model: string,
  lines: { id: string; text: string }[],
): Promise<{ claims: Claims; result: ChatResult }> {
  const body = lines.map((l) => `${l.id}: ${l.text}`).join('\n');
  let lastError = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const repair =
      attempt === 0
        ? ''
        : `\n\n上一次输出无法解析：${lastError}\n请只输出 {\"claims\":[...]}，每条只保留 text/kind/basis/risk。`;
    const result = await client.chat(
      [
        { role: 'system', content: '你是中文事实核查编辑，只输出严格 JSON。' },
        { role: 'user', content: `${PROMPT}\n\n台词：\n${body}${repair}` },
      ],
      { model, maxTokens: 3072, temperature: 0.1 },
    );
    try {
      const claims = ClaimSchema.parse(extractJson(result.text));
      return { claims, result };
    } catch (err) {
      lastError = err instanceof Error ? err.message.slice(0, 300) : String(err);
    }
  }
  throw new Error(`claims 输出无法解析：${lastError}`);
}

const KIND_LABEL: Record<string, string> = {
  number: '数字',
  causal: '因果',
  conclusion: '结论',
};

function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

export function claimsMarkdown(claims: Claims): string {
  if (!claims.claims.length) return '- 未发现需要核实的事实性断言';
  const rows = claims.claims.map(
    (c) =>
      `| ${KIND_LABEL[c.kind] ?? c.kind} | ${cell(c.text)} | ${cell(c.basis.length ? c.basis.join('；') : '—')} | ${c.risk} |`,
  );
  return [
    '| 类型 | 断言 | 依据 | 风险 |',
    '| --- | --- | --- | --- |',
    ...rows,
  ].join('\n');
}

export function riskyClaims(claims: Claims): number {
  return claims.claims.filter((c) => c.risk !== 'ok').length;
}

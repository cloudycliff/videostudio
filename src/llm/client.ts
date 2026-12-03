import type { LlmConfig } from './config.js';

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mediaType: string; base64: string };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ContentPart[];
}

export interface ChatResult {
  text: string;
  usage: { input: number; output: number };
  latencyMs: number;
  protocol: 'openai' | 'anthropic';
  finishReason?: string;
  raw?: unknown;
}

export function buildOpenAiBody(
  model: string,
  messages: ChatMessage[],
  maxTokens = 256,
  temperature = 0,
): Record<string, unknown> {
  return {
    model,
    messages: messages.map((m) => ({
      role: m.role,
      content:
        typeof m.content === 'string'
          ? m.content
          : m.content.map((p) =>
              p.type === 'text'
                ? { type: 'text', text: p.text }
                : {
                    type: 'image_url',
                    image_url: { url: `data:${p.mediaType};base64,${p.base64}` },
                  },
            ),
    })),
    temperature,
    max_tokens: maxTokens,
  };
}

export function buildAnthropicBody(
  model: string,
  messages: ChatMessage[],
  maxTokens = 256,
  temperature = 0,
): Record<string, unknown> {
  const textOf = (m: ChatMessage): string =>
    typeof m.content === 'string'
      ? m.content
      : m.content
          .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
          .map((p) => p.text)
          .join('\n\n');
  const system = messages
    .filter((m) => m.role === 'system')
    .map(textOf)
    .join('\n\n');
  const body: Record<string, unknown> = {
    model,
    max_tokens: maxTokens,
    temperature,
    messages: messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role,
        content:
          typeof m.content === 'string'
            ? m.content
            : m.content.map((p) =>
                p.type === 'text'
                  ? { type: 'text', text: p.text }
                  : {
                      type: 'image',
                      source: { type: 'base64', media_type: p.mediaType, data: p.base64 },
                    },
              ),
      })),
  };
  if (system) body.system = system;
  return body;
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        part && typeof part === 'object' && 'text' in part ? String((part as { text: unknown }).text) : '',
      )
      .join('');
  }
  return '';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class LlmClient {
  constructor(private readonly cfg: LlmConfig) {}

  get protocol(): 'openai' | 'anthropic' {
    return this.cfg.protocol;
  }

  async chat(
    messages: ChatMessage[],
    opts: { model?: string; maxTokens?: number; temperature?: number } = {},
  ): Promise<ChatResult> {
    const model = opts.model ?? this.cfg.models.planner;
    const maxTokens = opts.maxTokens ?? 256;
    const temperature = opts.temperature ?? 0;
    const started = Date.now();

    const isAnthropic = this.cfg.protocol === 'anthropic';
    const url = isAnthropic
      ? `${this.cfg.baseUrl}/messages`
      : `${this.cfg.baseUrl}/chat/completions`;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (isAnthropic) {
      headers['x-api-key'] = this.cfg.apiKey;
      headers['anthropic-version'] = '2023-06-01';
    } else {
      headers.authorization = `Bearer ${this.cfg.apiKey}`;
    }
    const body = isAnthropic
      ? buildAnthropicBody(model, messages, maxTokens, temperature)
      : buildOpenAiBody(model, messages, maxTokens, temperature);

    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= this.cfg.request.maxRetries; attempt++) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.cfg.request.timeoutMs);
        let res: Awaited<ReturnType<typeof fetch>>;
        try {
          res = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }
        const text = await res.text();
        if (!res.ok) {
          const retryable = res.status === 429 || res.status >= 500;
          if (retryable && attempt < this.cfg.request.maxRetries) {
            lastError = new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
            await sleep(500 * 2 ** attempt);
            continue;
          }
          throw new Error(`LLM HTTP ${res.status}: ${text.slice(0, 800)}`);
        }
        const json = JSON.parse(text) as Record<string, any>;
        if (isAnthropic) {
          return {
            text: contentText(json.content),
            usage: {
              input: Number(json.usage?.input_tokens ?? 0),
              output: Number(json.usage?.output_tokens ?? 0),
            },
            latencyMs: Date.now() - started,
            protocol: 'anthropic',
            finishReason: json.stop_reason ? String(json.stop_reason) : undefined,
            raw: json,
          };
        }
        return {
          text: contentText(json.choices?.[0]?.message?.content),
          usage: {
            input: Number(json.usage?.prompt_tokens ?? 0),
            output: Number(json.usage?.completion_tokens ?? 0),
          },
          latencyMs: Date.now() - started,
          protocol: 'openai',
          finishReason: json.choices?.[0]?.finish_reason
            ? String(json.choices[0].finish_reason)
            : undefined,
          raw: json,
        };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt >= this.cfg.request.maxRetries) break;
        await sleep(500 * 2 ** attempt);
      }
    }
    throw lastError ?? new Error('LLM request failed');
  }

  async listModels(): Promise<string[]> {
    const url = `${this.cfg.baseUrl}/models`;
    const headers: Record<string, string> =
      this.cfg.protocol === 'anthropic'
        ? { 'x-api-key': this.cfg.apiKey, 'anthropic-version': '2023-06-01' }
        : { authorization: `Bearer ${this.cfg.apiKey}` };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    let res: Awaited<ReturnType<typeof fetch>>;
    try {
      res = await fetch(url, { headers, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`LLM /models HTTP ${res.status}: ${text.slice(0, 400)}`);
    const json = JSON.parse(text) as { data?: { id?: string }[] };
    return (json.data ?? []).map((m) => String(m.id ?? '')).filter(Boolean);
  }
}

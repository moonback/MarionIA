import { accumulateToolCalls, parseSSE, type ToolCallDelta } from './stream.ts';
import type { ChatRequest, LlmClient, ModelInfo, ToolCall, Usage } from './types.ts';

const BASE = 'https://openrouter.ai/api/v1';
const MODELS_TTL_MS = 3600_000;

function toUsage(u: any): Usage {
  return { promptTokens: u?.prompt_tokens ?? 0, completionTokens: u?.completion_tokens ?? 0, cost: u?.cost ?? 0 };
}

export function createOpenRouterClient(opts: { apiKey: string; fetchImpl?: typeof fetch }): LlmClient {
  const doFetch = opts.fetchImpl ?? fetch;
  const headers = {
    Authorization: `Bearer ${opts.apiKey}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': 'http://localhost:3737',
    'X-Title': 'Marion',
  };

  async function call(path: string, init: RequestInit): Promise<Response> {
    const res = await doFetch(`${BASE}${path}`, { ...init, headers });
    if (!res.ok) {
      const text = await res.text();
      let msg = text;
      try { msg = JSON.parse(text).error?.message ?? text; } catch { /* keep raw text */ }
      throw new Error(`OpenRouter ${res.status}: ${msg}`);
    }
    return res;
  }

  const post = (req: ChatRequest, stream: boolean, signal?: AbortSignal) =>
    call('/chat/completions', { method: 'POST', signal, body: JSON.stringify({ ...req, stream, usage: { include: true } }) });

  async function* textChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
    const dec = new TextDecoder();
    for await (const part of body) yield dec.decode(part, { stream: true });
    // flush the decoder; trailing "\n" lets parseSSE emit a last unterminated data line
    yield dec.decode() + '\n';
  }

  let modelsCache: { at: number; list: ModelInfo[] } | undefined;

  return {
    async streamTurn(req, onDelta, signal) {
      const res = await post(req, true, signal);
      let content = '';
      let finishReason: string | null = null;
      let usage = toUsage(undefined);
      let seenUsage = false;
      const toolCalls: ToolCall[] = [];
      try {
        for await (const chunk of parseSSE(textChunks(res.body!)) as AsyncIterable<any>) {
          if (chunk.error) throw new Error(`OpenRouter ${chunk.error.code ?? ''}: ${chunk.error.message ?? 'erreur'}`.replace('OpenRouter :', 'OpenRouter:'));
          if (chunk.usage) { usage = toUsage(chunk.usage); seenUsage = true; }
          const choice = chunk.choices?.[0];
          if (!choice) continue;
          if (choice.finish_reason) finishReason = choice.finish_reason;
          const d = choice.delta ?? {};
          if (d.content) { content += d.content; onDelta(d.content); }
          if (d.tool_calls) accumulateToolCalls(toolCalls, d.tool_calls as ToolCallDelta[]);
        }
      } catch (e) {
        // OpenRouter sends usage only in the last chunk: if the stream dies before it, nothing can be recorded.
        const err = e instanceof SyntaxError ? new Error('OpenRouter: réponse de stream invalide') : e;
        if (seenUsage && err && typeof err === 'object') Object.assign(err, { partialUsage: usage });
        throw err;
      }
      return { content, toolCalls: toolCalls.filter(Boolean), finishReason, usage };
    },

    async complete(req, signal) {
      const json: any = await (await post(req, false, signal)).json();
      const msg = json.choices?.[0]?.message ?? {};
      return { content: msg.content ?? '', annotations: msg.annotations ?? [], usage: toUsage(json.usage) };
    },

    async embed(model, input, signal) {
      const json: any = await (await call('/embeddings', { method: 'POST', signal, body: JSON.stringify({ model, input }) })).json();
      const data = json.data as { index: number; embedding: number[] }[] | undefined;
      if (!Array.isArray(data) || data.length !== input.length) throw new Error("OpenRouter : réponse d'embeddings inattendue");
      return [...data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
    },

    async generateImage(model, prompt, signal) {
      const json: any = await (await post({ model, messages: [{ role: 'user', content: prompt }], modalities: ['image', 'text'] }, false, signal)).json();
      const dataUrl = json.choices?.[0]?.message?.images?.[0]?.image_url?.url;
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) throw new Error("OpenRouter : aucune image dans la réponse (ce modèle sait-il générer des images ?)");
      return { dataUrl, usage: toUsage(json.usage) };
    },

    async listModels() {
      if (modelsCache && Date.now() - modelsCache.at < MODELS_TTL_MS) return modelsCache.list;
      const json: any = await (await call('/models', { method: 'GET' })).json();
      const list: ModelInfo[] = (json.data as any[])
        .filter(m => m.supported_parameters?.includes('tools'))
        .map(m => ({
          id: m.id,
          name: m.name ?? m.id,
          contextLength: m.context_length ?? 0,
          promptPrice: Number(m.pricing?.prompt ?? 0) * 1e6,
          completionPrice: Number(m.pricing?.completion ?? 0) * 1e6,
          vision: !!m.architecture?.input_modalities?.includes('image'),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      modelsCache = { at: Date.now(), list };
      return list;
    },
  };
}

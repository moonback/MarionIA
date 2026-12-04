import type { ChatRequest, LlmClient, TurnResult } from '../src/types.ts';
export function fakeSSE(chunks: object[]): typeof fetch {
  return (async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(`data: ${JSON.stringify(ch)}\n\n`));
        c.enqueue(enc.encode('data: [DONE]\n\n'));
        c.close();
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch;
}

export function fakeClient(turns: Partial<TurnResult>[], opts: { complete?: string; streamError?: Error } = {}): LlmClient & { calls: number; requests: ChatRequest[] } {
  const c = {
    calls: 0,
    requests: [] as ChatRequest[],
    async streamTurn(req: ChatRequest, onDelta: (t: string) => void): Promise<TurnResult> {
      c.requests.push(req);
      if (opts.streamError) throw opts.streamError;
      const t = turns[c.calls++] ?? {};
      if (t.content) onDelta(t.content);
      return { content: '', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 0, completionTokens: 0, cost: 0 }, ...t };
    },
    async complete() { return { content: opts.complete ?? '', annotations: [], usage: { promptTokens: 0, completionTokens: 0, cost: 0 } }; },
    async listModels() { return []; },
  };
  return c;
}

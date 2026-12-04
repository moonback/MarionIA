import { expect, test } from 'vitest';
import { readSSE } from '../src/sse.ts';
import type { AgentEvent } from '../../server/src/types.ts';

const streamOf = (parts: string[]) =>
  new ReadableStream<Uint8Array>({
    start(c) { const enc = new TextEncoder(); for (const p of parts) c.enqueue(enc.encode(p)); c.close(); },
  });

test('readSSE parses events split across chunks', async () => {
  const res = new Response(streamOf(['data: {"type":"del', 'ta","text":"a"}\n\ndata: {"type":"done","reason":"stop"}\n\n']));
  const got: AgentEvent[] = [];
  await readSSE(res, (e) => got.push(e));
  expect(got).toEqual([{ type: 'delta', text: 'a' }, { type: 'done', reason: 'stop' }]);
});

test('readSSE handles multibyte chars split across chunks and a final unterminated event', async () => {
  const bytes = new TextEncoder().encode('data: {"type":"delta","text":"é"}');
  const res = new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(bytes.slice(0, 31)); c.enqueue(bytes.slice(31)); c.close(); } }));
  const got: AgentEvent[] = [];
  await readSSE(res, (e) => got.push(e));
  expect(got).toEqual([{ type: 'delta', text: 'é' }]);
});

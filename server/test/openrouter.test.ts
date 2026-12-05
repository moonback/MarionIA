import { expect, test } from 'vitest';
import { createOpenRouterClient } from '../src/openrouter.ts';
import { fakeSSE } from './fakes.ts';

test('streamTurn streams text and accumulates tool calls and usage', async () => {
  const client = createOpenRouterClient({ apiKey: 'k', fetchImpl: fakeSSE([
    { choices: [{ delta: { content: 'Bon' } }] },
    { choices: [{ delta: { content: 'jour', tool_calls: [{ index: 0, id: 't1', function: { name: 'recall', arguments: '{}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.001 } },
  ]) });
  const deltas: string[] = [];
  const r = await client.streamTurn({ model: 'm', messages: [] }, t => deltas.push(t));
  expect(deltas.join('')).toBe('Bonjour');
  expect(r).toMatchObject({ content: 'Bonjour', finishReason: 'tool_calls', usage: { promptTokens: 10, completionTokens: 5, cost: 0.001 } });
  expect(r.toolCalls[0].function.name).toBe('recall');
});

test('sends auth header and stream flags', async () => {
  let url = ''; let init: RequestInit = {};
  const inner = fakeSSE([{ choices: [{ delta: { content: 'x' } }] }]);
  const client = createOpenRouterClient({ apiKey: 'k', fetchImpl: ((u: any, i: any) => { url = String(u); init = i; return inner(u, i); }) as typeof fetch });
  await client.streamTurn({ model: 'm', messages: [] }, () => {});
  const h = init.headers as Record<string, string>;
  const body = JSON.parse(init.body as string);
  expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
  expect(h.Authorization).toBe('Bearer k');
  expect(h['HTTP-Referer']).toBe('http://localhost:3737');
  expect(h['X-Title']).toBe('Marion');
  expect(body.stream).toBe(true);
  expect(body.usage).toEqual({ include: true });
});

test('throws readable error on non-200', async () => {
  const client = createOpenRouterClient({ apiKey: 'k', fetchImpl: async () =>
    new Response(JSON.stringify({ error: { message: 'No endpoints found that support tool use' } }), { status: 404 }) });
  await expect(client.streamTurn({ model: 'm', messages: [] }, () => {}))
    .rejects.toThrow('OpenRouter 404: No endpoints found that support tool use');
});

test('stream error chunk throws with its code', async () => {
  const client = createOpenRouterClient({ apiKey: 'k', fetchImpl: fakeSSE([{ error: { code: 429, message: 'rate limited' } }]) });
  await expect(client.streamTurn({ model: 'm', messages: [] }, () => {})).rejects.toThrow('OpenRouter 429: rate limited');
});

test('final data line without trailing newline is kept; bad JSON gives readable error', async () => {
  const mk = (s: string) => (async () => new Response(s, { status: 200 })) as typeof fetch;
  const ok = createOpenRouterClient({ apiKey: 'k', fetchImpl: mk('data: {"choices":[{"delta":{"content":"hi"}}]}') });
  expect((await ok.streamTurn({ model: 'm', messages: [] }, () => {})).content).toBe('hi');
  const bad = createOpenRouterClient({ apiKey: 'k', fetchImpl: mk('data: {oops\n\n') });
  await expect(bad.streamTurn({ model: 'm', messages: [] }, () => {})).rejects.toThrow('OpenRouter: réponse de stream invalide');
});

test('complete returns content, annotations and usage', async () => {
  const client = createOpenRouterClient({ apiKey: 'k', fetchImpl: async () => new Response(JSON.stringify({
    choices: [{ message: { content: 'ok', annotations: [{ type: 'url_citation' }] } }],
    usage: { prompt_tokens: 1, completion_tokens: 2, cost: 0.5 } }), { status: 200 }) });
  expect(await client.complete({ model: 'm', messages: [] })).toEqual({
    content: 'ok', annotations: [{ type: 'url_citation' }], usage: { promptTokens: 1, completionTokens: 2, cost: 0.5 } });
});

test('listModels keeps only tool-capable models with per-million prices', async () => {
  let calls = 0;
  const client = createOpenRouterClient({ apiKey: 'k', fetchImpl: async () => { calls++; return new Response(JSON.stringify({ data: [
    { id: 'b', name: 'B', supported_parameters: [] },
    { id: 'a', name: 'A', context_length: 1000, supported_parameters: ['tools'],
      pricing: { prompt: '0.000003', completion: '0.000015' }, architecture: { input_modalities: ['text', 'image'] } },
  ] }), { status: 200 }); } });
  const expected = [{ id: 'a', name: 'A', contextLength: 1000, promptPrice: 3, completionPrice: 15, vision: true }];
  expect(await client.listModels()).toEqual(expected);
  expect(await client.listModels()).toEqual(expected);
  expect(calls).toBe(1);
});

test('streamTurn error carries the usage already received', async () => {
  const client = createOpenRouterClient({ apiKey: 'k', fetchImpl: fakeSSE([
    { choices: [{ delta: { content: 'x' } }], usage: { prompt_tokens: 10, completion_tokens: 1, cost: 0.01 } },
    { error: { code: 500, message: 'overloaded' } },
  ]) });
  const err: any = await client.streamTurn({ model: 'm', messages: [] }, () => {}).catch((e) => e);
  expect(err.partialUsage).toEqual({ promptTokens: 10, completionTokens: 1, cost: 0.01 });
});

test('embed posts to /embeddings and returns vectors in input order', async () => {
  let url = '', body: any;
  const client = createOpenRouterClient({ apiKey: 'k', fetchImpl: (async (u: any, i: any) => {
    url = String(u); body = JSON.parse(i.body);
    return new Response(JSON.stringify({ data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] }), { status: 200 });
  }) as typeof fetch });
  expect(await client.embed!('m', ['a', 'b'])).toEqual([[1], [2]]);
  expect(url).toMatch(/\/embeddings$/);
  expect(body).toEqual({ model: 'm', input: ['a', 'b'] });
  await expect(client.embed!('m', ['a', 'b', 'c'])).rejects.toThrow(/embeddings inattendue/);
});

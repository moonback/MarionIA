import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { addMemory, deleteMemory, findMemories, listMemories, memoryContext, searchMemories } from '../src/tools/memory.ts';
import { setSettings } from '../src/db.ts';
import type { LlmClient } from '../src/types.ts';
import { buildToolset } from '../src/tools/index.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
const bus = new EventBus();
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

test('remember then recall finds by keyword, accents ignored', () => {
  addMemory(db, "L'utilisatrice s'appelle Maysson et adore le café", 'profil');
  expect(searchMemories(db, 'quel cafe ?')[0].content).toContain('café');
});

test('FTS special characters never throw', () => {
  addMemory(db, "l'été", 'x');
  for (const q of ['"', 'a AND', '*', 'NEAR(', "l'été", '', '-x']) expect(() => searchMemories(db, q)).not.toThrow();
  expect(searchMemories(db, '')).toEqual([]);
  expect(searchMemories(db, '*')).toEqual([]);
  addMemory(db, 'boit de la limonade avec son frère');
  expect(searchMemories(db, 'de la son')).toEqual([]); // stopwords alone match nothing
});

test('deleting a memory removes it from search', () => {
  const m = addMemory(db, 'aime le jazz');
  expect(searchMemories(db, 'jazz')).toHaveLength(1);
  expect(deleteMemory(db, m.id)).toBe(true);
  expect(searchMemories(db, 'jazz')).toEqual([]);
  expect(deleteMemory(db, m.id)).toBe(false);
});

test('memoryContext is empty when nothing matches, lists ids otherwise', async () => {
  expect(await memoryContext(db, 'xyz')).toBe('');
  const m = addMemory(db, 'aime le jazz');
  expect(await memoryContext(db, 'mets du jazz')).toBe(`Ce que tu sais déjà de l'utilisatrice (mémoire) :\n- [${m.id}] aime le jazz`);
});

test('memory tools are autonomous-safe and work', async () => {
  const tools = Object.fromEntries(buildToolset('autonomous').map((t) => [t.name, t]));
  expect(Object.keys(tools)).toEqual(expect.arrayContaining(['remember', 'recall', 'forget']));
  const ctx = { db } as any;
  expect(await tools.recall.run({ query: 'jazz' }, ctx)).toBe('Aucun souvenir trouvé.');
  await tools.remember.run({ content: 'aime le jazz' }, ctx);
  expect(JSON.stringify(await tools.recall.run({ query: 'jazz' }, ctx))).toContain('aime le jazz');
  const id = listMemories(db)[0].id;
  await tools.forget.run({ id }, ctx);
  expect(listMemories(db)).toEqual([]);
});

test('memories routes: add, list, search, delete', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus, workspaceDir: '' });
  expect((await app.inject({ method: 'POST', url: '/api/memories', payload: { content: ' ' } })).statusCode).toBe(400);
  const m = (await app.inject({ method: 'POST', url: '/api/memories', payload: { content: 'aime le jazz', tags: 'goût' } })).json();
  await app.inject({ method: 'POST', url: '/api/memories', payload: { content: 'habite à Lyon' } });
  expect((await app.inject('/api/memories')).json()).toHaveLength(2);
  expect((await app.inject('/api/memories?q=')).json()).toHaveLength(2);
  expect((await app.inject('/api/memories?q=jazz')).json().map((x: any) => x.id)).toEqual([m.id]);
  expect((await app.inject({ method: 'DELETE', url: `/api/memories/${m.id}` })).statusCode).toBe(204);
  expect((await app.inject({ method: 'DELETE', url: `/api/memories/${m.id}` })).statusCode).toBe(404);
});

test('chat route injects matching memories into the system prompt', async () => {
  addMemory(db, 'aime le jazz');
  const client = fakeClient([{ content: 'ok' }]);
  const app = buildApp({ db, client, bus, workspaceDir: '' });
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'mets du jazz' } });
  expect((client.requests[0].messages[0] as any).content).toContain('aime le jazz');
});

// Fake embeddings: one axis per theme, plus a small constant so no vector is zero.
const THEMES = [/chat|félin|animal|chien/i, /café|thé|boisson/i, /musique|jazz|concert/i];
function embedClient(opts: { fail?: boolean } = {}) {
  const inputs: string[][] = [];
  const client = { ...fakeClient([]), async embed(_model: string, input: string[]) {
    inputs.push(input);
    if (opts.fail) throw new Error('OpenRouter 500: boom');
    return input.map((t) => [...THEMES.map((r) => (r.test(t) ? 1 : 0)), 0.05]);
  } } as LlmClient;
  return { client, inputs };
}

test('search by meaning finds a memory sharing no word with the query, and skips unrelated ones', async () => {
  const cat = addMemory(db, 'adore les félins');
  addMemory(db, 'boit du café le matin');
  const { client, inputs } = embedClient();
  expect(searchMemories(db, 'un animal de compagnie')).toEqual([]);
  expect((await findMemories(db, client, 'un animal de compagnie')).map((m) => m.id)).toEqual([cat.id]);
  expect(inputs[0]).toHaveLength(3); // the query and both memories
  await findMemories(db, client, 'un animal');
  expect(inputs[1]).toEqual(['un animal']); // vectors are kept
  const jazz = addMemory(db, 'aime le jazz');
  expect((await findMemories(db, client, 'un concert de musique')).map((m) => m.id)).toEqual([jazz.id]);
  expect(inputs[2]).toEqual(['un concert de musique', 'aime le jazz']); // only the new memory is embedded
});

test('word and meaning results are merged; a failure or no model falls back to words', async () => {
  const jazz = addMemory(db, 'aime le jazz');
  const cat = addMemory(db, 'adore les félins');
  const { client } = embedClient();
  expect((await findMemories(db, client, 'jazz et animal')).map((m) => m.id).sort()).toEqual([jazz.id, cat.id].sort());
  expect((await findMemories(db, embedClient({ fail: true }).client, 'jazz et animal')).map((m) => m.id)).toEqual([jazz.id]);
  setSettings(db, { embeddingModel: '' });
  const off = embedClient();
  expect((await findMemories(db, off.client, 'un animal')).map((m) => m.id)).toEqual([]);
  expect(off.inputs).toEqual([]);
});

test('changing the model re-embeds; deleting or editing a memory drops its vector', async () => {
  const cat = addMemory(db, 'adore les félins');
  const { client, inputs } = embedClient();
  await findMemories(db, client, 'animal');
  setSettings(db, { embeddingModel: 'autre/modele' });
  await findMemories(db, client, 'animal');
  expect(inputs[1]).toEqual(['animal', 'adore les félins']);
  db.prepare('UPDATE memories SET content = ? WHERE id = ?').run('adore les chiens', cat.id);
  expect(db.prepare('SELECT count(*) AS n FROM memory_vectors').get()).toEqual({ n: 0 });
  await findMemories(db, client, 'animal');
  deleteMemory(db, cat.id);
  expect(db.prepare('SELECT count(*) AS n FROM memory_vectors').get()).toEqual({ n: 0 });
});

test('settings: embeddingModel accepts a model id or empty, nothing else', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus, workspaceDir: '' });
  const put = (v: unknown) => app.inject({ method: 'PUT', url: '/api/settings', payload: { embeddingModel: v } });
  expect((await put('')).statusCode).toBe(200);
  expect((await put('qwen/qwen3-embedding-8b')).statusCode).toBe(200);
  expect((await put('a b')).statusCode).toBe(400);
  expect((await put(3)).statusCode).toBe(400);
});

test('memory suggestions: new durable facts only, nothing saved, usage recorded', async () => {
  addMemory(db, 'aime le jazz');
  let prompt = '';
  let reply = '```json\n["L\'utilisatrice a un chat nommé Caramel", "aime le jazz", "  ", 3, "L\'utilisatrice a un chat nommé Caramel"]\n```';
  const client = { ...fakeClient([]), async complete(req: { messages: { content: string }[] }) {
    prompt = req.messages[0].content;
    return { content: reply, annotations: [], usage: { promptTokens: 10, completionTokens: 5, cost: 0.001 } };
  } } as unknown as LlmClient;
  const app = buildApp({ db, client, bus, workspaceDir: '' });
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  const suggest = () => app.inject({ method: 'POST', url: `/api/conversations/${id}/memory-suggestions` });

  expect((await suggest()).json()).toEqual({ facts: [] }); // empty conversation: the model is not called
  expect(prompt).toBe('');
  const { addMessage } = await import('../src/conversations.ts');
  addMessage(db, { conversationId: id, role: 'user', content: "Mon chat Caramel a vomi, que faire ?" });
  addMessage(db, { conversationId: id, role: 'tool', content: 'secret-tool-output', toolCallId: 'x' });
  addMessage(db, { conversationId: id, role: 'assistant', content: 'Réponse de Marion' });
  expect((await suggest()).json()).toEqual({ facts: ["L'utilisatrice a un chat nommé Caramel"] });
  expect(prompt).toContain('- Mon chat Caramel a vomi');
  expect(prompt).toContain('- aime le jazz');
  expect(prompt).not.toContain('secret-tool-output');
  expect(prompt).not.toContain('Réponse de Marion');
  expect(listMemories(db)).toHaveLength(1);
  expect(db.prepare('SELECT sum(cost) AS c FROM usage WHERE conversation_id = ?').get(id)).toEqual({ c: 0.001 });

  reply = 'Je ne sais pas [oups';
  expect((await suggest()).json()).toEqual({ facts: [] });
  reply = '[pas du json]';
  expect((await suggest()).statusCode).toBe(502);
  expect((await app.inject({ method: 'POST', url: '/api/conversations/nope/memory-suggestions' })).statusCode).toBe(404);
});

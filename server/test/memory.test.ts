import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { addMemory, deleteMemory, listMemories, memoryContext, searchMemories } from '../src/tools/memory.ts';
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
});

test('deleting a memory removes it from search', () => {
  const m = addMemory(db, 'aime le jazz');
  expect(searchMemories(db, 'jazz')).toHaveLength(1);
  expect(deleteMemory(db, m.id)).toBe(true);
  expect(searchMemories(db, 'jazz')).toEqual([]);
  expect(deleteMemory(db, m.id)).toBe(false);
});

test('memoryContext is empty when nothing matches, lists ids otherwise', () => {
  expect(memoryContext(db, 'xyz')).toBe('');
  const m = addMemory(db, 'aime le jazz');
  expect(memoryContext(db, 'mets du jazz')).toBe(`Ce que tu sais déjà de l'utilisatrice (mémoire) :\n- [${m.id}] aime le jazz`);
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

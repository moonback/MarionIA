import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { addMessage, createConversation, getConversation, getMessages, searchConversations } from '../src/conversations.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

const setup = () => buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '' });
const branch = (app: ReturnType<typeof setup>, id: string, payload: object) =>
  app.inject({ method: 'POST', url: `/api/conversations/${id}/branch`, payload });
const texts = (id: string) => getMessages(db, id).map((m) => `${m.role}:${m.content}`);

function seed() {
  const c = createConversation(db, { kind: 'chat', model: 'm', title: 'Voyage' });
  const add = (role: 'user' | 'assistant' | 'tool', content: string, extra = {}) => addMessage(db, { conversationId: c.id, role, content, ...extra });
  add('user', 'Q1');
  add('assistant', '', { toolCalls: [{ id: 't1', type: 'function', function: { name: 'web', arguments: '{}' } }] });
  add('tool', 'résultat', { toolCallId: 't1' });
  add('assistant', 'R1');
  add('user', 'Q2');
  add('assistant', 'R2');
  return c.id;
}

test('a branch copies whole exchanges up to the chosen one and leaves the source untouched', async () => {
  const app = setup();
  const id = seed();
  const res = await branch(app, id, { turn: 0 });
  expect(res.statusCode).toBe(200);
  const c = res.json();
  expect(c).toMatchObject({ title: 'Voyage (branche)', model: 'm', kind: 'chat' });
  expect(texts(c.id)).toEqual(['user:Q1', 'assistant:', 'tool:résultat', 'assistant:R1']); // tool call kept with its result
  expect(getMessages(db, c.id)[1].toolCalls?.[0].id).toBe('t1');
  expect(texts(id)).toHaveLength(6);
  expect(searchConversations(db, 'R1').map((h) => h.conversation.id).sort()).toEqual([id, c.id].sort()); // copies are searchable

  expect(texts((await branch(app, id, { turn: 1 })).json().id)).toEqual(texts(id)); // last exchange: full copy
});

test('DELETE /api/conversations removes every chat but keeps scheduled job runs', async () => {
  const app = setup();
  const chat = seed();
  db.prepare('UPDATE conversations SET archived = 1 WHERE id = ?').run(chat);
  createConversation(db, { kind: 'chat', model: 'm', channel: 'telegram' });
  const job = createConversation(db, { kind: 'job', model: 'm' });
  const res = await app.inject({ method: 'DELETE', url: '/api/conversations' });
  expect(res.json()).toEqual({ deleted: 2 });
  expect(db.prepare('SELECT id FROM conversations').all().map((r: any) => r.id)).toEqual([job.id]);
  expect(getMessages(db, chat)).toEqual([]);
  expect(searchConversations(db, 'R1')).toEqual([]);
});

test('branch keeps the persona and rejects bad input', async () => {
  const app = setup();
  const id = seed();
  db.prepare("INSERT INTO personas (id, name, instructions) VALUES (7, 'Guide', 'x')").run();
  db.prepare('UPDATE conversations SET persona_id = 7 WHERE id = ?').run(id);
  const c = (await branch(app, id, { turn: 0 })).json();
  expect(getConversation(db, c.id)?.personaId).toBe(7);

  expect((await branch(app, id, { turn: 2 })).statusCode).toBe(404);
  expect((await branch(app, id, { turn: -1 })).statusCode).toBe(400);
  expect((await branch(app, id, { turn: '0' })).statusCode).toBe(400);
  expect((await branch(app, 'nope', { turn: 0 })).statusCode).toBe(404);
});

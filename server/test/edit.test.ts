import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { createConversation, getMessages, searchConversations } from '../src/conversations.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

const setup = () => {
  const client = fakeClient([{ content: 'R1' }, { content: 'R2' }, { content: 'R3' }], { complete: 'Titre' });
  const app = buildApp({ db, client, bus: new EventBus(), workspaceDir: '' });
  const post = (id: string, payload: object) => app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload });
  return { app, client, post };
};
const texts = (id: string) => getMessages(db, id).map((m) => `${m.role}:${m.content}`);

test('editIndex replaces that user message and drops everything after it', async () => {
  const { client, post } = setup();
  const { id } = createConversation(db, { kind: 'chat', model: 'm' });
  await post(id, { content: 'Q1' });
  await post(id, { content: 'Q2' });
  expect(texts(id)).toEqual(['user:Q1', 'assistant:R1', 'user:Q2', 'assistant:R2']);

  const res = await post(id, { content: 'Q2 bis', editIndex: 1 });
  expect(res.statusCode).toBe(200);
  expect(texts(id)).toEqual(['user:Q1', 'assistant:R1', 'user:Q2 bis', 'assistant:R3']);
  // the model only saw the edited history
  expect(JSON.stringify(client.requests.at(-1)!.messages)).not.toContain('"Q2"');
  expect(searchConversations(db, 'R2')).toEqual([]);
});

test('editing the first message restarts the conversation', async () => {
  const { post } = setup();
  const { id } = createConversation(db, { kind: 'chat', model: 'm' });
  await post(id, { content: 'Q1' });
  await post(id, { content: 'Nouveau départ', editIndex: 0 });
  expect(texts(id)).toEqual(['user:Nouveau départ', 'assistant:R2']);
});

test('invalid editIndex is rejected and nothing is deleted', async () => {
  const { post } = setup();
  const { id } = createConversation(db, { kind: 'chat', model: 'm' });
  await post(id, { content: 'Q1' });
  for (const editIndex of [1, -1, 0.5, '0', null]) {
    expect((await post(id, { content: 'x', editIndex })).statusCode).toBe(400);
  }
  expect((await post(id, { content: '', editIndex: 0 })).statusCode).toBe(400); // other validation runs first
  expect(texts(id)).toEqual(['user:Q1', 'assistant:R1']);
});

test('job runs cannot be edited', async () => {
  const { post } = setup();
  const { id } = createConversation(db, { kind: 'job', model: 'm' });
  expect((await post(id, { content: 'x', editIndex: 0 })).statusCode).toBe(400);
});

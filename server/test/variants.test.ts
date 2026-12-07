import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb, setSettings } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { addMessage } from '../src/conversations.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

test('regenerate keeps every answer as a variant; switching shows it whole, a new message starts over', async () => {
  // Scripted answers: a tool call then 'alpha', then 'bravo', 'charlie', 'delta'.
  const client = fakeClient([
    { toolCalls: [{ id: 't1', type: 'function', function: { name: 'task_list', arguments: '{}' } }] }, { content: 'alpha' },
    { content: 'bravo' }, { content: 'charlie' }, { content: 'delta' },
  ], { complete: 'Titre' });
  const app = buildApp({ db, client, bus: new EventBus(), workspaceDir: '' });
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  const post = (payload: object) => app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload });
  const state = async () => {
    const r = (await app.inject(`/api/conversations/${id}`)).json();
    return { v: r.variants, roles: r.messages.map((m: { role: string }) => m.role).join(','), last: r.messages.at(-1).content };
  };

  expect((await post({ regenerate: true })).statusCode).toBe(400); // nothing asked yet
  await post({ content: 'question' });
  expect(await state()).toEqual({ v: { index: 1, count: 1 }, roles: 'user,assistant,tool,assistant', last: 'alpha' });

  await post({ regenerate: true });
  expect(await state()).toEqual({ v: { index: 2, count: 2 }, roles: 'user,assistant', last: 'bravo' });
  expect(client.requests.at(-1)!.messages.at(-1)).toEqual({ role: 'user', content: 'question' }); // the old answer is not sent back

  const back = await app.inject({ method: 'POST', url: `/api/conversations/${id}/variants/1` });
  expect(back.json().variants).toEqual({ index: 1, count: 2 });
  expect(await state()).toEqual({ v: { index: 1, count: 2 }, roles: 'user,assistant,tool,assistant', last: 'alpha' }); // tool rows come back too
  expect((await app.inject('/api/search?q=alpha')).json()).toHaveLength(1);
  expect((await app.inject('/api/search?q=bravo')).json()).toEqual([]); // hidden variants are not searchable

  await post({ regenerate: true });
  expect(await state()).toMatchObject({ v: { index: 3, count: 3 }, last: 'charlie' });
  await app.inject({ method: 'POST', url: `/api/conversations/${id}/variants/2` });
  expect(await state()).toMatchObject({ v: { index: 2, count: 3 }, last: 'bravo' });
  for (const n of ['9', '0', 'abc', '-1']) expect((await app.inject({ method: 'POST', url: `/api/conversations/${id}/variants/${n}` })).statusCode).toBe(404);
  for (const payload of [{ regenerate: true, content: 'x' }, { regenerate: true, editIndex: 0 }, { regenerate: 'oui' }])
    expect((await post(payload)).statusCode, JSON.stringify(payload)).toBe(400);
  expect(await state()).toMatchObject({ v: { index: 2, count: 3 }, last: 'bravo' }); // rejected requests changed nothing

  await post({ content: 'autre question' });
  expect(await state()).toMatchObject({ v: { index: 1, count: 1 }, last: 'delta' });
  expect(db.prepare('SELECT COUNT(*) AS n FROM answer_variants').get()).toEqual({ n: 0 });
});


test('rewrite uses the utility model and does not change conversation messages', async () => {
  const client = fakeClient([], { complete: 'Version raccourcie.' });
  setSettings(db, { utilityModel: 'test/utility-model' });
  const app = buildApp({ db, client, bus: new EventBus(), workspaceDir: '' });
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  // Seed the conversation directly: the chat endpoint also schedules an asynchronous summary
  // and title generation, which would make usage/activity counts race with this rewrite test.
  addMessage(db, { conversationId: id, role: 'user', content: 'Question initiale' });
  const before = (await app.inject(`/api/conversations/${id}`)).json().messages;
  const res = await app.inject({ method: 'POST', url: `/api/conversations/${id}/rewrite`, payload: { text: 'Un texte à raccourcir.', action: 'shorter' } });
  expect(res.statusCode).toBe(200);
  expect(res.json().text).toBe('Version raccourcie.');
  expect((await app.inject(`/api/conversations/${id}`)).json().messages).toEqual(before);
  expect(db.prepare('SELECT COUNT(*) AS n FROM usage').get()).toEqual({ n: 1 });
  expect(db.prepare('SELECT model FROM usage ORDER BY id DESC LIMIT 1').get()).toEqual({ model: 'test/utility-model' });
  expect(db.prepare("SELECT COUNT(*) AS n FROM activity WHERE kind='model'").get()).toEqual({ n: 1 });
});

test('rewrite rejects empty text and unknown actions', async () => {
  const client = fakeClient([], { complete: 'ok' });
  const app = buildApp({ db, client, bus: new EventBus(), workspaceDir: '' });
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  const post = (payload: object) => app.inject({ method: 'POST', url: `/api/conversations/${id}/rewrite`, payload });
  expect((await post({ text: '', action: 'shorter' })).statusCode).toBe(400);
  expect((await post({ text: 'texte', action: 'unknown' })).statusCode).toBe(400);
});

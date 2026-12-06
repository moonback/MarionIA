import { expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { createConversation } from '../src/conversations.ts';
import { fakeClient } from './fakes.ts';

test('a conversation takes a folder name and a colour label, and they can be removed', async () => {
  const db = openDb(':memory:');
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '/tmp/none' });
  const c = createConversation(db, { kind: 'chat', model: 'm' });
  const patch = (payload: object) => app.inject({ method: 'PATCH', url: `/api/conversations/${c.id}`, payload });

  const ok = await patch({ folder: '  Projet Alpha ', label: 'blue' });
  expect(ok.statusCode).toBe(200);
  expect(ok.json()).toMatchObject({ folder: 'Projet Alpha', label: 'blue' });
  expect((await app.inject('/api/conversations')).json()[0]).toMatchObject({ folder: 'Projet Alpha', label: 'blue' });

  expect((await patch({ folder: null, label: null })).json()).toMatchObject({ folder: null, label: null });
  db.close();
});

test('invalid folder or label is refused and nothing changes', async () => {
  const db = openDb(':memory:');
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '/tmp/none' });
  const c = createConversation(db, { kind: 'chat', model: 'm' });
  const patch = (payload: object) => app.inject({ method: 'PATCH', url: `/api/conversations/${c.id}`, payload });

  expect((await patch({ label: 'rose' })).statusCode).toBe(400);
  expect((await patch({ folder: '   ' })).statusCode).toBe(400);
  expect((await patch({ folder: 'x'.repeat(61) })).statusCode).toBe(400);
  expect((await patch({ folder: 42 })).statusCode).toBe(400);
  expect((await patch({ folder: 'ok', label: 'nope' })).statusCode).toBe(400);
  const list = (await app.inject('/api/conversations')).json();
  expect(list[0]).toMatchObject({ folder: null, label: null });
  db.close();
});

import { expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { addMessage, createConversation, listConversations } from '../src/conversations.ts';
import { refreshSummary, SUMMARY_EVERY } from '../src/chatTurn.ts';
import { fakeClient } from './fakes.ts';

const say = (db: ReturnType<typeof openDb>, id: string, n: number) => {
  for (let i = 0; i < n; i++) addMessage(db, { conversationId: id, role: i % 2 ? 'assistant' : 'user', content: `message ${i}` });
};

test('a summary is written after the first exchange, then again only every few messages', async () => {
  const db = openDb(':memory:');
  const client = fakeClient([], { complete: 'Préparation du lancement de Marion.' });
  const c = createConversation(db, { kind: 'chat', model: 'm' });
  expect(await refreshSummary(db, client, c.id)).toBeNull(); // no exchange yet
  say(db, c.id, 2);
  expect(await refreshSummary(db, client, c.id)).toBe('Préparation du lancement de Marion.');
  expect(await refreshSummary(db, client, c.id)).toBeNull(); // nothing new
  say(db, c.id, SUMMARY_EVERY - 1);
  expect(await refreshSummary(db, client, c.id)).toBeNull(); // not enough new messages yet
  say(db, c.id, 1);
  expect(await refreshSummary(db, client, c.id)).not.toBeNull();
  expect(listConversations(db)[0].summary).toBe('Préparation du lancement de Marion.');
  db.close();
});

test('no summary when the model answers nothing', async () => {
  const db = openDb(':memory:');
  const c = createConversation(db, { kind: 'chat', model: 'm' });
  say(db, c.id, 2);
  expect(await refreshSummary(db, fakeClient([], { complete: '  ' }), c.id)).toBeNull();
  expect(listConversations(db)[0].summary).toBeNull();
  db.close();
});

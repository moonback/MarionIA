import { afterEach, beforeEach, expect, test } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, migrate, openDb } from '../src/db.ts';
import { addMessage, createConversation, deleteConversation, renameConversation, searchConversations } from '../src/conversations.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let db: DatabaseSync;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

const conv = (title?: string) => createConversation(db, { kind: 'chat', model: 'm', title });
const ids = (q: string) => searchConversations(db, q).map((h) => h.conversation.id);

test('finds string and multipart messages, accents and prefixes ignored, all terms required', () => {
  const a = conv('A');
  const b = conv('B');
  addMessage(db, { conversationId: a.id, role: 'user', content: 'Prépare le café de demain' });
  addMessage(db, { conversationId: b.id, role: 'assistant', content: [{ type: 'text', text: 'Recette du gâteau au café' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,x' } }] });
  expect(ids('cafe').sort()).toEqual([a.id, b.id].sort());
  expect(ids('gat')).toEqual([b.id]);
  expect(ids('café demain')).toEqual([a.id]);
  expect(ids('café pizza')).toEqual([]);
});

test('snippet marks the match with control characters', () => {
  const a = conv();
  addMessage(db, { conversationId: a.id, role: 'user', content: 'Le rendez-vous chez le dentiste est mardi' });
  expect(searchConversations(db, 'dentiste')[0].snippet).toContain('\u0002dentiste\u0003');
});

test('tool output is not indexed; deleting a conversation removes its messages from the index', () => {
  const a = conv();
  addMessage(db, { conversationId: a.id, role: 'tool', content: 'secretoutil', toolCallId: 't' });
  addMessage(db, { conversationId: a.id, role: 'user', content: 'licorne' });
  expect(ids('secretoutil')).toEqual([]);
  deleteConversation(db, a.id);
  expect(ids('licorne')).toEqual([]);
  expect(db.prepare('SELECT count(*) AS n FROM messages_fts').get()).toEqual({ n: 0 });
});

test('matches titles, including renamed ones, and lists each conversation once', () => {
  const a = conv('Vacances été');
  addMessage(db, { conversationId: a.id, role: 'user', content: 'vacances en Bretagne' });
  addMessage(db, { conversationId: a.id, role: 'assistant', content: 'Bonnes vacances !' });
  expect(ids('ete')).toEqual([a.id]);
  expect(ids('vacances')).toEqual([a.id]);
  renameConversation(db, a.id, 'Budget');
  expect(ids('budget')).toEqual([a.id]);
});

test('FTS syntax in the query never throws', () => {
  addMessage(db, { conversationId: conv().id, role: 'user', content: "l'été" });
  for (const q of ['"', 'a AND', '*', 'NEAR(', "l'été", '', '-x', 'OR OR', '^col:']) expect(() => searchConversations(db, q)).not.toThrow();
  expect(searchConversations(db, '  ')).toEqual([]);
});

test('migration backfills messages written before the index existed', () => {
  const old = new DatabaseSync(':memory:');
  MIGRATIONS.slice(0, -1).forEach((m) => old.exec(m));
  old.exec(`PRAGMA user_version = ${MIGRATIONS.length - 1}`);
  old.exec(`INSERT INTO conversations (id, kind, model) VALUES ('c', 'chat', 'm');
    INSERT INTO messages (id, conversation_id, role, content_json) VALUES ('1', 'c', 'user', '"ancien message"'), ('2', 'c', 'tool', '"bruit"');`);
  migrate(old);
  expect(searchConversations(old, 'ancien').map((h) => h.conversation.id)).toEqual(['c']);
  expect(searchConversations(old, 'bruit')).toEqual([]);
  old.close();
});

test('GET /api/search returns hits', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '' });
  const a = conv();
  addMessage(db, { conversationId: a.id, role: 'user', content: 'orchidée' });
  const res = await app.inject('/api/search?q=orchidee');
  expect(res.json().map((h: any) => h.conversation.id)).toEqual([a.id]);
  expect((await app.inject('/api/search')).json()).toEqual([]);
});

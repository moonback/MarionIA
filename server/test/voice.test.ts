import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { createConversation, getMessages } from '../src/conversations.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
const bus = new EventBus();
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

test('voice session is disabled cleanly when GEMINI_API_KEY is absent', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus, workspaceDir: '' });
  const conversation = createConversation(db, { kind: 'chat', model: 'test' });
  const response = await app.inject({ method: 'POST', url: '/api/voice/session', payload: { conversationId: conversation.id } });
  expect(response.statusCode).toBe(503);
  expect(response.json().error).toContain('GEMINI_API_KEY');
});

test('voice transcripts are persisted in the existing conversation history', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus, workspaceDir: '' });
  const conversation = createConversation(db, { kind: 'chat', model: 'test' });
  const response = await app.inject({
    method: 'POST', url: '/api/voice/transcript',
    payload: { conversationId: conversation.id, role: 'user', text: 'Bonjour Marion' },
  });
  expect(response.statusCode).toBe(200);
  expect(getMessages(db, conversation.id).map((m) => [m.role, m.content])).toEqual([['user', 'Bonjour Marion']]);
});

test('voice transcript rejects empty and oversized text', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus, workspaceDir: '' });
  const conversation = createConversation(db, { kind: 'chat', model: 'test' });
  for (const text of ['', '  ', 'x'.repeat(20_001)]) {
    const response = await app.inject({ method: 'POST', url: '/api/voice/transcript', payload: { conversationId: conversation.id, role: 'assistant', text } });
    expect(response.statusCode).toBe(400);
  }
});

import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

// A model that answers only when stopped: the run stays in progress until POST /stop.
const blockingClient = () => {
  const base = fakeClient([]);
  return {
    ...base,
    streamTurn: (_req: unknown, _onDelta: unknown, signal?: AbortSignal) =>
      new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('arrêtée')))),
  } as unknown as ReturnType<typeof fakeClient>;
};

test('one answer at a time per conversation; Stop ends it and then there is nothing left to stop', async () => {
  const app = buildApp({ db, client: blockingClient(), bus: new EventBus(), workspaceDir: '' });
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();

  const first = app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'Bonjour' } });
  await new Promise((r) => setTimeout(r, 50));

  expect((await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'Encore' } })).statusCode).toBe(409);
  expect((await app.inject({ method: 'POST', url: `/api/conversations/${id}/stop` })).json()).toEqual({ stopped: true });
  await first;
  expect((await app.inject({ method: 'POST', url: `/api/conversations/${id}/stop` })).statusCode).toBe(404);
});

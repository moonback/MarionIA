import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus, type BusEvent } from '../src/events.ts';
import { notify } from '../src/tools/notify.ts';
import { buildToolset } from '../src/tools/index.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
let bus: EventBus;
beforeEach(() => { db = openDb(':memory:'); bus = new EventBus(); });
afterEach(() => db.close());

test('notify persists and broadcasts to current subscribers only', () => {
  const got: BusEvent[] = []; const off = bus.subscribe((e) => got.push(e));
  notify(db, bus, { title: 'Rappel', body: 'Appeler maman' });
  off(); notify(db, bus, { title: 'x', body: 'y' });
  expect(got).toHaveLength(1);
  expect((db.prepare('select count(*) n from notifications').get() as any).n).toBe(2);
});

test('a throwing subscriber does not break notify or other subscribers', () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  const got: BusEvent[] = [];
  bus.subscribe(() => { throw new Error('boom'); }); bus.subscribe((e) => got.push(e));
  expect(() => notify(db, bus, { title: 'a', body: 'b' })).not.toThrow();
  expect(got).toHaveLength(1);
  expect(err).toHaveBeenCalled(); err.mockRestore();
});

test('notify tool links the notification to the conversation and is autonomous-safe', async () => {
  const tool = buildToolset('autonomous').find((t) => t.name === 'notify')!;
  const got: BusEvent[] = []; bus.subscribe((e) => got.push(e));
  expect(await tool.run({ title: 'T', body: 'B' }, { db, bus, conversationId: 'c1' } as any)).toBe('Notification envoyée.');
  expect(got[0]).toMatchObject({ type: 'notification', notification: { title: 'T', conversationId: 'c1', read: false } });
  await expect(tool.run({ title: '', body: 'B' }, { db, bus } as any)).rejects.toThrow('requis');
});

test('GET /api/events streams a notification and unsubscribes on disconnect', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus, workspaceDir: '' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const ac = new AbortController();
  try {
    const port = (app.server.address() as { port: number }).port;
    const res = await fetch(`http://127.0.0.1:${port}/api/events`, { signal: ac.signal });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(bus.listenerCount()).toBe(1);
    notify(db, bus, { title: 'Salut', body: 'Corps' });
    const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) { const { done, value } = await reader.read(); if (done) break; buf += dec.decode(value); if (buf.includes('data:')) break; }
    const line = buf.split('\n').find((l) => l.startsWith('data:'))!;
    expect(JSON.parse(line.slice(5))).toMatchObject({ type: 'notification', notification: { title: 'Salut' } });
    ac.abort();
    for (let i = 0; i < 50 && bus.listenerCount() > 0; i++) await new Promise((r) => setTimeout(r, 20));
    expect(bus.listenerCount()).toBe(0);
  } finally { ac.abort(); await app.close(); }
});

test('notifications routes list and mark read', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus, workspaceDir: '' });
  notify(db, bus, { title: 'a', body: 'b' });
  expect((await app.inject('/api/notifications')).json()).toMatchObject([{ title: 'a', read: false }]);
  expect((await app.inject({ method: 'POST', url: '/api/notifications/read-all' })).statusCode).toBe(204);
  expect((await app.inject('/api/notifications')).json()).toMatchObject([{ read: true }]);
});

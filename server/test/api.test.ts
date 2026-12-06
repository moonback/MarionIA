import { afterEach, beforeEach, expect, test } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
const bus = new EventBus();
const mk = (client = fakeClient([{ content: 'Salut' }], { complete: 'Premier échange' })) =>
  buildApp({ db, client, bus, workspaceDir: '' });
const sse = (body: string) => body.split('\n\n').filter(Boolean).map((l) => JSON.parse(l.slice(6)));
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

test('POST messages streams agent events as SSE and persists', async () => {
  const app = mk();
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  const res = await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'Bonjour' } });
  expect(res.headers['content-type']).toContain('text/event-stream');
  const events = sse(res.body);
  expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['delta', 'usage', 'done', 'title']));
  expect(events.at(-1).type).toBe('done');
  const conv = (await app.inject(`/api/conversations/${id}`)).json();
  expect(conv.messages).toHaveLength(2);
  expect(conv.conversation.title).toBe('Premier échange');
});

test('LLM failure becomes an error event', async () => {
  const app = mk(fakeClient([], { streamError: new Error('OpenRouter 404: x') }));
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  const res = await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'Bonjour' } });
  expect(sse(res.body).at(-1)).toEqual({ type: 'error', message: 'OpenRouter 404: x' });
});

test('empty content is rejected with 400', async () => {
  const app = mk();
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  for (const content of ['', '  ', []]) {
    const res = await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toEqual(expect.any(String));
  }
});

test('settings validation rejects temperature 5 and unknown keys; valid update persists', async () => {
  const app = mk();
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { temperature: 5 } })).statusCode).toBe(400);
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { foo: 1 } })).statusCode).toBe(400);
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { persona: ' ' } })).statusCode).toBe(400);
  const ok = await app.inject({ method: 'PUT', url: '/api/settings', payload: { temperature: 1.5 } });
  expect(ok.json().temperature).toBe(1.5);
  expect((await app.inject('/api/settings')).json().temperature).toBe(1.5);
});

test('unknown conversation returns 404', async () => {
  const app = mk();
  expect((await app.inject('/api/conversations/nope')).statusCode).toBe(404);
  expect((await app.inject({ method: 'PATCH', url: '/api/conversations/nope', payload: { title: 'x' } })).statusCode).toBe(404);
  expect((await app.inject({ method: 'DELETE', url: '/api/conversations/nope' })).statusCode).toBe(404);
  expect((await app.inject({ method: 'POST', url: '/api/conversations/nope/messages', payload: { content: 'a' } })).statusCode).toBe(404);
});

test('list, rename, delete, models', async () => {
  const app = mk();
  const c = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  expect((await app.inject('/api/conversations?kind=chat')).json()).toHaveLength(1);
  expect((await app.inject('/api/conversations?kind=job')).json()).toHaveLength(0);
  expect((await app.inject('/api/conversations?kind=x')).statusCode).toBe(400);
  expect((await app.inject({ method: 'PATCH', url: `/api/conversations/${c.id}`, payload: { title: 'T' } })).json().title).toBe('T');
  expect((await app.inject({ method: 'DELETE', url: `/api/conversations/${c.id}` })).statusCode).toBe(204);
  expect((await app.inject('/api/models')).json()).toEqual([]);
});

test('settings rejects inherited keys with 400', async () => {
  const app = mk();
  for (const k of ['constructor', 'toString']) {
    const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: JSON.parse(`{"${k}":1}`) });
    expect(res.statusCode).toBe(400);
  }
});

test('model override in POST messages persists to the conversation', async () => {
  const client = fakeClient([{ content: 'ok' }]);
  const app = mk(client);
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'Hi', model: 'x/other' } });
  expect(client.requests[0].model).toBe('x/other');
  expect((await app.inject(`/api/conversations/${id}`)).json().conversation.model).toBe('x/other');
});

test('title failure is ignored: no title event, still ends with done', async () => {
  const client = fakeClient([{ content: 'ok' }]);
  client.complete = async () => { throw new Error('boom'); };
  const app = mk(client);
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  const events = sse((await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'Hi' } })).body);
  expect(events.some((e) => e.type === 'title')).toBe(false);
  expect(events.at(-1).type).toBe('done');
  expect((await app.inject(`/api/conversations/${id}`)).json().conversation.title).toBeNull();
});

const img = (url: string) => ({ type: 'image_url', image_url: { url } });
const postParts = async (app: ReturnType<typeof mk>, content: unknown) => {
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  return app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content } });
};

test('rejects remote image urls and more than 4 images', async () => {
  const app = mk();
  const ok = 'data:image/jpeg;base64,AA';
  expect((await postParts(app, [{ type: 'text', text: 'x' }, img('http://evil/x.png')])).statusCode).toBe(400);
  expect((await postParts(app, [img('data:text/html;base64,AA')])).statusCode).toBe(400);
  expect((await postParts(app, [img(ok), img(ok), img(ok), img(ok), img(ok)])).statusCode).toBe(400);
  expect((await postParts(app, [{ type: 'text', text: 'x' }, img(ok), img(ok), img(ok), img(ok)])).statusCode).toBe(200);
});

test('rejects malformed content parts', async () => {
  const app = mk();
  for (const bad of [[null], ['x'], [{ type: 'text', text: 5 }], [{ type: 'bogus' }], [{ type: 'image_url' }], [{ type: 'image_url', image_url: {} }]])
    expect((await postParts(app, bad)).statusCode).toBe(400);
});

test('accepts a body larger than the Fastify default (25 MB limit)', async () => {
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(2 * 1024 * 1024);
  expect((await postParts(mk(), [{ type: 'text', text: 'x' }, img(big)])).statusCode).toBe(200);
});

test('serves the SPA for non-API routes, JSON 404 for unknown API routes, no path escape', async () => {
  const dist = mkdtempSync(join(tmpdir(), 'marion-dist-'));
  writeFileSync(join(dist, 'index.html'), '<html><div id="root"></div></html>');
  const app = buildApp({ db, client: fakeClient([]), bus, workspaceDir: '', webDist: dist });
  expect((await app.inject('/jobs')).body).toContain('<div id="root">');
  const r = await app.inject('/api/nope');
  expect(r.statusCode).toBe(404);
  expect(r.json()).toHaveProperty('error');
  for (const url of ['/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json']) {
    expect((await app.inject(url)).body).not.toContain('"workspaces"');
  }
  rmSync(dist, { recursive: true });
});

test('title generation usage is recorded', async () => {
  const client = fakeClient([{ content: 'ok' }]);
  client.complete = async () => ({ content: 'Titre', annotations: [], usage: { promptTokens: 7, completionTokens: 3, cost: 0.002 } });
  const app = mk(client);
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'Hi' } });
  // The summary (written after the answer) is a utility call too, so the title's row is one of possibly several.
  expect(db.prepare('SELECT prompt_tokens, cost FROM usage WHERE conversation_id = ? AND prompt_tokens = 7').all(id)).toContainEqual({ prompt_tokens: 7, cost: 0.002 });
});

test('pin and archive: pinned first, archived hidden but listed apart and still searchable', async () => {
  const app = mk();
  const make = async (title: string) => {
    const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
    await app.inject({ method: 'PATCH', url: `/api/conversations/${id}`, payload: { title } });
    return id as string;
  };
  const a = await make('Alpha'), b = await make('Bêta'), c = await make('Gamma');
  db.prepare("UPDATE conversations SET updated_at = CASE id WHEN ? THEN '1' WHEN ? THEN '2' ELSE '3' END").run(a, b); // c is the most recent
  const titles = async (q = '') => (await app.inject(`/api/conversations?kind=chat${q}`)).json().map((x: { title: string }) => x.title);
  expect(await titles()).toEqual(['Gamma', 'Bêta', 'Alpha']);

  const pin = await app.inject({ method: 'PATCH', url: `/api/conversations/${a}`, payload: { pinned: true } });
  expect(pin.json()).toMatchObject({ title: 'Alpha', pinned: true, archived: false });
  await app.inject({ method: 'PATCH', url: `/api/conversations/${b}`, payload: { archived: true } });
  expect(await titles()).toEqual(['Alpha', 'Gamma']);
  expect(await titles('&archived=1')).toEqual(['Bêta']);
  expect((await app.inject('/api/search?q=beta')).json().map((h: { conversation: { title: string } }) => h.conversation.title)).toEqual(['Bêta']);

  await app.inject({ method: 'PATCH', url: `/api/conversations/${b}`, payload: { archived: false, title: 'Bêta 2' } });
  expect(await titles()).toEqual(['Alpha', 'Gamma', 'Bêta 2']);

  for (const payload of [{}, { pinned: 'oui' }, { archived: 1 }, { title: ' ' }, { color: 'red' }, { title: 'X', pinned: 'oui' }])
    expect((await app.inject({ method: 'PATCH', url: `/api/conversations/${c}`, payload })).statusCode, JSON.stringify(payload)).toBe(400);
  expect((await app.inject(`/api/conversations/${c}`)).json().conversation.title).toBe('Gamma'); // rejected patch changed nothing
});

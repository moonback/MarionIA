import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { send } from '../../web/src/api.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
const mk = () => buildApp({ db, client: fakeClient([{ content: 'ok' }]), bus: new EventBus(), workspaceDir: '' });
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

const newJob = async (app: ReturnType<typeof mk>) =>
  (await app.inject({ method: 'POST', url: '/api/jobs', payload: { name: 'j', prompt: 'p', schedule: { type: 'interval', minutes: 60 } } })).json().id as number;

test('client contract: body-less POST and DELETE built by web send() are not rejected with 400', async () => {
  const app = mk();
  const id = await newJob(app);
  const h = (m: string) => (send(m) as { headers?: Record<string, string> }).headers ?? {};
  expect((await app.inject({ method: 'POST', url: '/api/notifications/read-all', headers: h('POST') })).statusCode).toBe(204);
  expect((await app.inject({ method: 'POST', url: `/api/jobs/${id}/run`, headers: h('POST') })).statusCode).toBe(202);
  const c = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  expect((await app.inject({ method: 'DELETE', url: `/api/conversations/${c.id}`, headers: h('DELETE') })).statusCode).toBe(204);
});

test('forged Host is rejected with 403', async () => {
  const res = await mk().inject({ url: '/api/settings', headers: { host: 'evil.example:3737' } });
  expect(res.statusCode).toBe(403);
  expect(res.json().error).toBeTruthy();
});

test('local Hosts are accepted on any port', async () => {
  const app = mk();
  for (const host of ['127.0.0.1:3737', 'localhost:5173', '[::1]:3737', 'localhost'])
    expect((await app.inject({ url: '/api/settings', headers: { host } })).statusCode).toBe(200);
});

test('cross-site Origin POST (text/plain) is rejected and the job does not run', async () => {
  const app = mk();
  const id = await newJob(app);
  const res = await app.inject({ method: 'POST', url: `/api/jobs/${id}/run`, headers: { origin: 'http://evil.example', 'content-type': 'text/plain' }, payload: 'x' });
  expect(res.statusCode).toBe(403);
  expect((db.prepare('SELECT running FROM jobs WHERE id = ?').get(id) as { running: number }).running).toBe(0);
  expect((db.prepare('SELECT COUNT(*) AS n FROM conversations WHERE job_id = ?').get(id) as { n: number }).n).toBe(0);
});

test('Origin from the Vite dev server is allowed; missing Origin is allowed', async () => {
  const app = mk();
  expect((await app.inject({ method: 'POST', url: '/api/conversations', headers: { origin: 'http://localhost:5173' }, payload: {} })).statusCode).toBe(200);
  expect((await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).statusCode).toBe(200);
});

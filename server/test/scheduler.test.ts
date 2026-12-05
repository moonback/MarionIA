import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { getCostSince, openDb, recordUsage, setSettings } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { computeNextRun, createJob, getJob, listJobs, runJob, startScheduler, tick, type SchedulerDeps } from '../src/scheduler.ts';
import { buildToolset } from '../src/tools/index.ts';
import { listNotifications } from '../src/tools/notify.ts';
import { getMessages } from '../src/conversations.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
let client: ReturnType<typeof fakeClient>;
let bus: EventBus;
let deps: SchedulerDeps;
const NOW = new Date('2026-12-04T10:00:00');
const mk = (turns: Parameters<typeof fakeClient>[0] = [{ content: 'fait' }]) => {
  client = fakeClient(turns);
  deps = { db, client, bus, workspaceDir: '.', now: () => NOW };
};
beforeEach(() => { db = openDb(':memory:'); bus = new EventBus(); mk(); });
afterEach(() => { db.close(); vi.useRealTimers(); });

test('computeNextRun', () => {
  const t = new Date('2026-12-04T10:00:00');
  expect(computeNextRun({ type: 'interval', minutes: 60 }, t)).toEqual(new Date('2026-12-04T11:00:00'));
  expect(computeNextRun({ type: 'interval', minutes: 1 }, t)).toEqual(new Date('2026-12-04T10:05:00'));
  expect(computeNextRun({ type: 'daily', time: '09:00' }, t)).toEqual(new Date('2026-12-05T09:00:00'));
  expect(computeNextRun({ type: 'daily', time: '10:00' }, t)).toEqual(new Date('2026-12-05T10:00:00'));
  expect(computeNextRun({ type: 'daily', time: '18:30' }, t)).toEqual(new Date('2026-12-04T18:30:00'));
  expect(computeNextRun({ type: 'once', at: '2026-12-04T09:00:00' }, t)).toBeNull();
});

test('missed interval job runs once then reschedules from now', async () => {
  createJob(db, { name: 'veille', prompt: 'p', schedule: { type: 'interval', minutes: 60 } }, new Date('2026-12-01T00:00:00'));
  const now = new Date('2026-12-04T10:00:00');
  await tick({ ...deps, now: () => now });
  await tick({ ...deps, now: () => now });
  expect(client.calls).toBe(1);
  expect(listJobs(db)[0].nextRunAt).toBe(new Date('2026-12-04T11:00:00').toISOString());
});

test('skips job when daily cost cap reached (also via runJob directly)', async () => {
  setSettings(db, { dailyCostCap: 0.5 });
  recordUsage(db, { conversationId: null, model: 'm', promptTokens: 0, completionTokens: 0, cost: 0.6 });
  const job = createJob(db, { name: 'veille', prompt: 'p', schedule: { type: 'interval', minutes: 60 } }, NOW);
  expect(await runJob(deps, job)).toBe('skipped');
  expect(client.calls).toBe(0);
  expect(listNotifications(db)[0].title).toContain('Plafond');
  expect(listNotifications(db)[0].body).toContain('veille');
  expect(getJob(db, job.id)!.nextRunAt).toBe(new Date('2026-12-05T00:05:00').toISOString());
  expect(getJob(db, job.id)!.lastStatus).toBe('skipped');
});

test('autonomous toolset excludes write tools', () => {
  const names = buildToolset('autonomous').map((t) => t.name);
  for (const n of ['file_write', 'schedule_job', 'cancel_job']) expect(names).not.toContain(n);
  expect(names).toEqual(expect.arrayContaining(['web_search', 'fetch_url', 'remember', 'recall', 'notify', 'task_add', 'list_jobs']));
  expect(buildToolset('interactive').map((t) => t.name)).toEqual(expect.arrayContaining(['schedule_job', 'cancel_job']));
});

test('once job is disabled after running and its result is notified with the conversation id', async () => {
  mk([{ content: 'Résumé final' }]);
  const events: unknown[] = [];
  bus.subscribe((e) => events.push(e));
  createJob(db, { name: 'objectif', prompt: 'cherche', schedule: { type: 'once', at: '2026-12-04T09:00:00' } }, NOW);
  await tick(deps);
  const j = listJobs(db)[0];
  expect(j.enabled).toBe(false);
  expect(j.running).toBe(false);
  expect(j.lastStatus).toBe('ok');
  const n = listNotifications(db)[0];
  expect(n.title).toContain('objectif');
  expect(n.body).toBe('Résumé final');
  expect(n.conversationId).toBe(j.lastConversationId);
  expect(events).toContainEqual({ type: 'job_finished', jobId: j.id, conversationId: j.lastConversationId, status: 'ok' });
  const msgs = getMessages(db, j.lastConversationId!);
  expect(msgs[0].content).toContain('Tâche autonome planifiée');
  expect(msgs[0].content).toContain('cherche');
  const row = db.prepare('SELECT kind, job_id FROM conversations WHERE id = ?').get(j.lastConversationId!) as any;
  expect(row).toEqual({ kind: 'job', job_id: j.id });
});

test('job run costs are recorded and count toward the daily cap', async () => {
  mk([{ content: 'ok', usage: { promptTokens: 1, completionTokens: 1, cost: 0.4 } }]);
  const job = createJob(db, { name: 'j', prompt: 'p', schedule: { type: 'interval', minutes: 60 } }, NOW);
  await runJob(deps, job);
  expect(getCostSince(db, new Date('2026-12-04T00:00:00').toISOString())).toBeCloseTo(0.4);
});

test('runJob error notifies and records status; tick isolates failing jobs', async () => {
  client = fakeClient([], { streamError: new Error('boom') });
  deps = { ...deps, client };
  createJob(db, { name: 'a', prompt: 'p', schedule: { type: 'interval', minutes: 60 } }, new Date('2026-12-01T00:00:00'));
  createJob(db, { name: 'b', prompt: 'p', schedule: { type: 'interval', minutes: 60 } }, new Date('2026-12-01T00:00:00'));
  await tick(deps);
  const jobs = listJobs(db);
  expect(jobs.map((j) => j.lastStatus)).toEqual(['error', 'error']);
  expect(jobs.every((j) => !j.running)).toBe(true);
  expect(listNotifications(db).some((n) => n.body.includes('Échec : boom'))).toBe(true);
});

test('tick resets running even if runJob throws', async () => {
  createJob(db, { name: 'a', prompt: 'p', schedule: { type: 'interval', minutes: 60 } }, new Date('2026-12-01T00:00:00'));
  const bad = { ...deps, bus: { emit() { throw new Error('bus'); } } as unknown as EventBus };
  await tick(bad);
  expect(listJobs(db)[0].running).toBe(false);
});

test('startScheduler clears stale running flags and stops', async () => {
  vi.useFakeTimers();
  const j = createJob(db, { name: 'a', prompt: 'p', schedule: { type: 'interval', minutes: 60 } }, NOW);
  db.prepare('UPDATE jobs SET running = 1 WHERE id = ?').run(j.id);
  const stop = startScheduler(deps);
  expect(getJob(db, j.id)!.running).toBe(false);
  stop();
});

const mkApp = () => buildApp({ db, client, bus, workspaceDir: '.', now: () => NOW });

test('jobs routes: validation, crud, run-now 409', async () => {
  const app = mkApp();
  const post = (schedule: unknown) => app.inject({ method: 'POST', url: '/api/jobs', payload: { name: 'n', prompt: 'p', schedule } });
  for (const s of [{ type: 'interval', minutes: 4 }, { type: 'interval', minutes: 5.5 }, { type: 'daily', time: '24:00' }, { type: 'daily', time: '09:60' },
    { type: 'once', at: 'nope' }, { type: 'x' }, null]) expect((await post(s)).statusCode).toBe(400);
  const ok = await post({ type: 'daily', time: '09:30' });
  expect(ok.statusCode).toBe(200);
  const id = ok.json().id;
  expect((await app.inject({ method: 'PATCH', url: `/api/jobs/${id}`, payload: { enabled: false } })).json().enabled).toBe(false);
  expect((await app.inject({ method: 'PATCH', url: '/api/jobs/abc', payload: {} })).statusCode).toBe(400);
  expect((await app.inject({ method: 'PATCH', url: '/api/jobs/999', payload: {} })).statusCode).toBe(404);
  expect((await app.inject({ method: 'POST', url: '/api/jobs/999/run' })).statusCode).toBe(404);

  db.prepare('UPDATE jobs SET running = 1 WHERE id = ?').run(id);
  expect((await app.inject({ method: 'POST', url: `/api/jobs/${id}/run` })).statusCode).toBe(409);
  db.prepare('UPDATE jobs SET running = 0 WHERE id = ?').run(id);
  expect((await app.inject({ method: 'POST', url: `/api/jobs/${id}/run` })).statusCode).toBe(202);
  await vi.waitFor(() => expect(getJob(db, id)!.lastStatus).toBe('ok'));
  await vi.waitFor(() => expect(getJob(db, id)!.running).toBe(false));
  const runs = await app.inject({ method: 'GET', url: `/api/jobs/${id}/runs` });
  expect(runs.json()).toHaveLength(1);
  expect((await app.inject({ method: 'DELETE', url: `/api/jobs/${id}` })).statusCode).toBe(204);
  expect((await app.inject({ method: 'DELETE', url: `/api/jobs/${id}` })).statusCode).toBe(404);
});

test('manual run respects the cost cap', async () => {
  setSettings(db, { dailyCostCap: 0.5 });
  recordUsage(db, { conversationId: null, model: 'm', promptTokens: 0, completionTokens: 0, cost: 0.6 });
  const app = mkApp();
  const id = (await app.inject({ method: 'POST', url: '/api/jobs', payload: { name: 'n', prompt: 'p', schedule: { type: 'interval', minutes: 60 } } })).json().id;
  await app.inject({ method: 'POST', url: `/api/jobs/${id}/run` });
  await vi.waitFor(() => expect(getJob(db, id)!.lastStatus).toBe('skipped'));
  expect(client.calls).toBe(0);
});

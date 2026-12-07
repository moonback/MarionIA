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
  // 2026-12-04 is a Friday (5)
  expect(computeNextRun({ type: 'weekly', day: 0, time: '18:00' }, t)).toEqual(new Date('2026-12-06T18:00:00'));
  expect(computeNextRun({ type: 'weekly', day: 5, time: '18:00' }, t)).toEqual(new Date('2026-12-04T18:00:00'));
  expect(computeNextRun({ type: 'weekly', day: 5, time: '09:00' }, t)).toEqual(new Date('2026-12-11T09:00:00'));
  expect(computeNextRun({ type: 'weekly', day: 1, time: '10:00' }, t)).toEqual(new Date('2026-12-07T10:00:00'));
  expect(computeNextRun({ type: 'once', at: '2026-12-04T09:00:00' }, t)).toBeNull();
});

test('parseSchedule accepts a weekly schedule with a day 0-6', async () => {
  const { parseSchedule } = await import('../src/tools/jobs.ts');
  expect(parseSchedule({ type: 'weekly', day: 0, time: '18:00', extra: 1 })).toEqual({ type: 'weekly', day: 0, time: '18:00' });
  for (const bad of [{ type: 'weekly', day: 7, time: '18:00' }, { type: 'weekly', day: 1.5, time: '18:00' }, { type: 'weekly', time: '18:00' }, { type: 'weekly', day: 1, time: '25:00' }])
    expect(parseSchedule(bad), JSON.stringify(bad)).toBeNull();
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
  // Live view: the open conversation is told about the run (a final update is always sent).
  expect(events).toContainEqual({ type: 'conversation_updated', conversationId: j.lastConversationId });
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

test('jobs cancel: 404 quand aucun objectif ne tourne', async () => {
  const id = (await mkApp().inject({ method: 'POST', url: '/api/jobs', payload: { name: 'c', prompt: 'p', schedule: { type: 'daily', time: '09:30' } } })).json().id;
  expect((await mkApp().inject({ method: 'POST', url: `/api/jobs/${id}/cancel` })).statusCode).toBe(404);
  expect((await mkApp().inject({ method: 'POST', url: '/api/jobs/abc/cancel' })).statusCode).toBe(400);
});

test('jobs generate: une phrase devient un prompt, sortie invalide refusée', async () => {
  const gen = (c: ReturnType<typeof fakeClient>, prompt: unknown) =>
    buildApp({ db, client: c, bus, workspaceDir: '.', now: () => NOW }).inject({ method: 'POST', url: '/api/jobs/generate', payload: { prompt } });
  expect((await gen(fakeClient([], { complete: '{"prompt":"Fais une veille React"}' }), 'veille React')).json()).toEqual({ prompt: 'Fais une veille React' });
  expect((await gen(fakeClient([], { complete: '```json\n{"prompt":"Ok"}\n```' }), 'x')).json()).toEqual({ prompt: 'Ok' });
  expect((await gen(fakeClient([], { complete: 'pas du json' }), 'veille')).statusCode).toBe(502);
  expect((await gen(fakeClient([], { complete: '{"other":1}' }), 'veille')).statusCode).toBe(502);
  expect((await gen(fakeClient([], { complete: '{"prompt":"x"}' }), '   ')).statusCode).toBe(400);
});

test('jobs routes: validation, crud, run-now 409', async () => {
  const app = mkApp();
  const post = (schedule: unknown) => app.inject({ method: 'POST', url: '/api/jobs', payload: { name: 'n', prompt: 'p', schedule } });
  for (const s of [{ type: 'interval', minutes: 4 }, { type: 'interval', minutes: 525_601 }, { type: 'once', at: '12/25/2026' }, { type: 'interval', minutes: 5.5 }, { type: 'daily', time: '24:00' }, { type: 'daily', time: '09:60' },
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

test('corrupt schedule_json: tick does not throw, job is disabled, listJobs and GET still work', async () => {
  const ins = db.prepare("INSERT INTO jobs (name, prompt, schedule_json, enabled, next_run_at) VALUES (?,?,?,1,'2026-01-01T00:00:00.000Z')");
  ins.run('bad', 'p', '{bad');
  ins.run('shape', 'p', '{"type":"daily"}');
  await expect(tick(deps)).resolves.toBeUndefined();
  const jobs = listJobs(db);
  expect(jobs.map((j) => j.enabled)).toEqual([false, false]);
  expect(jobs.map((j) => j.lastStatus)).toEqual(['error', 'error']);
  expect(jobs[0].schedule).toBeNull();
  expect((await mkApp().inject({ method: 'GET', url: '/api/jobs' })).statusCode).toBe(200);
  expect(client.calls).toBe(0);
});

test('cap skip never reschedules earlier than the own next slot', async () => {
  setSettings(db, { dailyCostCap: 0.5 });
  recordUsage(db, { conversationId: null, model: 'm', promptTokens: 0, completionTokens: 0, cost: 0.6 });
  const daily = createJob(db, { name: 'd', prompt: 'p', schedule: { type: 'daily', time: '09:00' } }, new Date('2026-12-03T10:00:00'));
  const once = createJob(db, { name: 'o', prompt: 'p', schedule: { type: 'once', at: '2026-12-20T09:00:00' } }, NOW);
  await tick({ ...deps, now: () => new Date('2026-12-04T09:30:00') }); // daily due, skipped
  expect(getJob(db, daily.id)!.nextRunAt).toBe(new Date('2026-12-05T09:00:00').toISOString());
  await runJob(deps, once);
  expect(getJob(db, once.id)!.nextRunAt).toBe(new Date('2026-12-20T09:00:00').toISOString());
});

test('once goal without at is due now and accepted by the route', async () => {
  const r = await mkApp().inject({ method: 'POST', url: '/api/jobs', payload: { name: 'g', prompt: 'p', schedule: { type: 'once' } } });
  expect(r.statusCode).toBe(200);
  await tick(deps);
  expect(client.calls).toBe(1);
  expect(listJobs(db)[0].enabled).toBe(false);
});

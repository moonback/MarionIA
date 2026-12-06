import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { addTask, completeTask, deleteTask, listTasks } from '../src/tools/tasks.ts';
import { buildToolset } from '../src/tools/index.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

test('task_add / task_list / task_complete', async () => {
  const tools = Object.fromEntries(buildToolset('autonomous').map((t) => [t.name, t]));
  expect(Object.keys(tools)).toEqual(expect.arrayContaining(['task_add', 'task_list', 'task_complete']));
  const ctx = { db } as any;
  expect(await tools.task_list.run({}, ctx)).toBe('Aucune tâche.');
  await tools.task_add.run({ title: 'Appeler Léa', dueAt: '2026-12-10' }, ctx);
  expect(await tools.task_list.run({}, ctx)).toContain('Appeler Léa');
  const id = listTasks(db)[0].id;
  expect(JSON.parse(await tools.task_complete.run({ id }, ctx) as string)).toMatchObject({ action: 'completed', task: { id, title: 'Appeler Léa', done: true } });
  expect(await tools.task_list.run({}, ctx)).toBe('Aucune tâche.');
  await expect(tools.task_complete.run({ id: 999 }, ctx)).rejects.toThrow('introuvable');
  await expect(tools.task_add.run({ title: '  ' }, ctx)).rejects.toThrow('title');
});

test('task_add and task_update say what changed; task_update only touches the fields given', async () => {
  const tools = Object.fromEntries(buildToolset('autonomous').map((t) => [t.name, t]));
  const ctx = { db } as any;
  const added = JSON.parse(await tools.task_add.run({ title: 'Payer la cantine', dueAt: '2026-12-10' }, ctx) as string);
  expect(added).toMatchObject({ action: 'added', task: { title: 'Payer la cantine', dueAt: '2026-12-10', done: false } });
  const id = added.task.id;
  const moved = JSON.parse(await tools.task_update.run({ id, dueAt: '2026-12-12' }, ctx) as string);
  expect(moved).toMatchObject({ action: 'updated', task: { id, title: 'Payer la cantine', dueAt: '2026-12-12' } });
  expect(JSON.parse(await tools.task_update.run({ id, dueAt: '' }, ctx) as string).task.dueAt).toBeNull();
  await expect(tools.task_update.run({ id }, ctx)).rejects.toThrow('rien à modifier');
  await expect(tools.task_update.run({ id, title: ' ' }, ctx)).rejects.toThrow('title');
  await expect(tools.task_update.run({ id: 999, title: 'x' }, ctx)).rejects.toThrow('introuvable');
});

test('listTasks orders undone by due date (nulls last), done last, filters done', () => {
  const a = addTask(db, { title: 'sans date' });
  const b = addTask(db, { title: 'tard', dueAt: '2026-12-20' });
  const c = addTask(db, { title: 'tôt', dueAt: '2026-12-01' });
  expect(listTasks(db).map((t) => t.id)).toEqual([c.id, b.id, a.id]);
  expect(completeTask(db, c.id)).toBe(true);
  expect(listTasks(db).map((t) => t.id)).toEqual([b.id, a.id]);
  const all = listTasks(db, { includeDone: true });
  expect(all.map((t) => t.id)).toEqual([b.id, a.id, c.id]);
  expect(all[2]).toMatchObject({ done: true, doneAt: expect.any(String) });
  expect(deleteTask(db, a.id)).toBe(true);
  expect(deleteTask(db, a.id)).toBe(false);
});

test('tasks API: validation, patch, delete', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '' });
  expect((await app.inject({ method: 'POST', url: '/api/tasks', payload: { title: ' ' } })).statusCode).toBe(400);
  const t = (await app.inject({ method: 'POST', url: '/api/tasks', payload: { title: 'x', dueAt: '2026-12-10' } })).json();
  const p = await app.inject({ method: 'PATCH', url: `/api/tasks/${t.id}`, payload: { done: true } });
  expect(p.json()).toMatchObject({ done: true, doneAt: expect.any(String) });
  expect((await app.inject({ method: 'PATCH', url: `/api/tasks/${t.id}`, payload: { done: 'oui' } })).statusCode).toBe(400);
  expect((await app.inject({ method: 'PATCH', url: '/api/tasks/abc', payload: {} })).statusCode).toBe(400);
  expect((await app.inject({ method: 'PATCH', url: '/api/tasks/999', payload: {} })).statusCode).toBe(404);
  expect((await app.inject('/api/tasks')).json()).toEqual([]);
  expect((await app.inject('/api/tasks?includeDone=1')).json()).toHaveLength(1);
  expect((await app.inject('/api/tasks?includeDone=1&includeDone=1')).statusCode).toBe(200);
  expect((await app.inject({ method: 'DELETE', url: '/api/tasks/1x' })).statusCode).toBe(400);
  expect((await app.inject({ method: 'DELETE', url: `/api/tasks/${t.id}` })).statusCode).toBe(204);
  expect((await app.inject({ method: 'DELETE', url: `/api/tasks/${t.id}` })).statusCode).toBe(404);
});

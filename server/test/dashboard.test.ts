import { expect, test } from 'vitest';
import { openDb, recordUsage } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { suggest, todayTasks, upcomingRuns } from '../src/routes/dashboard.ts';
import { addTask, updateTask } from '../src/tools/tasks.ts';
import { createJob } from '../src/tools/jobs.ts';
import { fakeClient } from './fakes.ts';

const now = new Date(2026, 11, 6, 12, 0); // local noon
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).toISOString();
const task = (id: number, dueAt: string | null, done = false) => ({ id, title: `t${id}`, notes: '', dueAt, done, createdAt: at(1, 8), doneAt: null });

test('today: open tasks due today or earlier, overdue counted apart, oldest first, done and future ones left out', () => {
  const tasks = [
    task(1, at(6, 18)),          // today, evening
    task(2, at(5, 10)),          // yesterday: overdue
    task(3, at(6, 9)),           // today, morning
    task(4, at(7, 9)),           // tomorrow: not today
    task(5, at(6, 9), true),     // done
    task(6, null),               // no due date
  ];
  const r = todayTasks(tasks, now);
  expect(r.items.map((t) => t.id)).toEqual([2, 3, 1]);
  expect(r.overdue).toBe(1);
});

test('upcoming runs: enabled jobs with a next run, soonest first, at most five', () => {
  const job = (id: number, nextRunAt: string | null, enabled = true) => ({ id, name: `j${id}`, enabled, nextRunAt } as any);
  const jobs = [job(1, at(8, 8)), job(2, at(7, 8)), job(3, null), job(4, at(9, 8), false), ...[10, 11, 12, 13].map((d) => job(d, at(d, 8)))];
  expect(upcomingRuns(jobs).map((j) => j.id)).toEqual([2, 1, 10, 11, 12]);
});

test('suggestions: overdue tasks, spending near the cap, no scheduled job; at most three, none when all is well', () => {
  expect(suggest({ overdue: 0, enabledJobs: 2, today: 0.1, cap: 1 })).toEqual([]);
  expect(suggest({ overdue: 2, enabledJobs: 0, today: 0.9, cap: 1 })).toHaveLength(3);
  expect(suggest({ overdue: 0, enabledJobs: 1, today: 0.85, cap: 1 })[0]).toContain('85 %');
  expect(suggest({ overdue: 1, enabledJobs: 1, today: 0, cap: 0 })).toEqual([expect.stringContaining('1 tâche en retard')]);
});

test('GET /api/dashboard gathers tasks, runs, spending and suggestions', async () => {
  const db = openDb(':memory:');
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '/tmp/none' });
  addTask(db, { title: 'Appeler', dueAt: new Date().toISOString() });
  const done = addTask(db, { title: 'Fait', dueAt: new Date().toISOString() });
  updateTask(db, done.id, { done: true });
  createJob(db, { name: 'Briefing', prompt: 'bonjour', schedule: { type: 'daily', time: '08:00' }, enabled: true }, new Date());
  recordUsage(db, { conversationId: null, model: 'm', promptTokens: 1, completionTokens: 1, cost: 0.9 });

  const body = (await app.inject('/api/dashboard')).json();
  expect(body.tasks.items.map((t: { title: string }) => t.title)).toEqual(['Appeler']);
  expect(body.upcoming.map((j: { name: string }) => j.name)).toEqual(['Briefing']);
  expect(body.spend).toEqual({ today: 0.9, cap: 1 });
  expect(body.suggestions).toEqual([expect.stringContaining('90 %')]);
  db.close();
});

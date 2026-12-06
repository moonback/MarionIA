import { expect, test } from 'vitest';
import { formatDue, jobChange, taskChange } from '../src/components/ToolCard.tsx';

const task = { id: 3, title: 'Appeler le garage', notes: '', dueAt: '2026-12-11', done: false, createdAt: '2026-12-06T10:00:00.000Z', doneAt: null };
const run = (over: object) => ({ id: 'c1', name: 'task_add', args: {}, status: 'done', result: JSON.stringify({ action: 'added', task }), ...over }) as any;

test('a finished task tool run gives the line its action and task', () => {
  expect(taskChange(run({}))).toEqual({ action: 'added', task });
  expect(taskChange(run({ name: 'task_update', result: JSON.stringify({ action: 'updated', task }) }))?.action).toBe('updated');
  expect(taskChange(run({ name: 'task_complete', result: JSON.stringify({ action: 'completed', task: { ...task, done: true } }) }))?.task.done).toBe(true);
});

test('no task line for other tools, unfinished or failed runs, and older text results', () => {
  expect(taskChange(run({ name: 'task_list' }))).toBeNull();
  expect(taskChange(run({ status: 'running', result: undefined }))).toBeNull();
  expect(taskChange(run({ status: 'error', result: 'Erreur : Tâche introuvable' }))).toBeNull();
  expect(taskChange(run({ result: 'Tâche ajoutée (id 3).' }))).toBeNull(); // conversations from before this change
  expect(taskChange(run({ result: '{"action":"deleted","task":{"title":"x"}}' }))).toBeNull();
});

test('a finished schedule_job / cancel_job run gives the line its action and job; anything else gives none', () => {
  const job = { id: 1, name: 'Briefing', prompt: 'p', schedule: { type: 'daily', time: '08:00' }, enabled: true, nextRunAt: '2026-12-08T07:00:00.000Z',
    lastRunAt: null, lastStatus: null, lastConversationId: null, running: false, createdAt: '2026-12-07T09:00:00.000Z' };
  const jr = (over: object) => run({ name: 'schedule_job', result: JSON.stringify({ action: 'scheduled', job }), ...over });
  expect(jobChange(jr({}))).toEqual({ action: 'scheduled', job });
  expect(jobChange(jr({ name: 'cancel_job', result: JSON.stringify({ action: 'cancelled', job }) }))?.action).toBe('cancelled');
  expect(jobChange(jr({ name: 'update_job', result: JSON.stringify({ action: 'updated', job }) }))?.action).toBe('updated');
  expect(jobChange(jr({ name: 'list_jobs' }))).toBeNull();
  expect(jobChange(jr({ status: 'running', result: undefined }))).toBeNull(); // still waiting for approval: the card shows the buttons
  expect(jobChange(jr({ result: 'Job planifié (id 1), prochaine exécution : …' }))).toBeNull(); // conversations from before this change
});

test('formatDue keeps a date-only due date on its calendar day, and shows odd values as they are', () => {
  expect(formatDue('2026-12-11')).toMatch(/11 déc/);
  expect(formatDue('demain')).toBe('demain');
});

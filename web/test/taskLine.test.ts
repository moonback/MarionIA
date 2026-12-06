import { expect, test } from 'vitest';
import { formatDue, taskChange } from '../src/components/ToolCard.tsx';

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

test('formatDue keeps a date-only due date on its calendar day, and shows odd values as they are', () => {
  expect(formatDue('2026-12-11')).toMatch(/11 déc/);
  expect(formatDue('demain')).toBe('demain');
});

import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { listJobs } from '../src/tools/jobs.ts';
import { buildToolset } from '../src/tools/index.ts';

let db: ReturnType<typeof openDb>;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

const now = () => new Date(2026, 11, 7, 10); // Monday 7 December 2026, 10:00 local time
const tools = () => Object.fromEntries(buildToolset('interactive').map((t) => [t.name, t]));

test('schedule_job says what it scheduled, with the next run', async () => {
  const ctx = { db, now } as any;
  const r = JSON.parse(await tools().schedule_job.run({ name: 'Briefing', prompt: 'Résume ma journée', schedule: { type: 'daily', time: '08:00' } }, ctx) as string);
  expect(r).toMatchObject({ action: 'scheduled', job: { name: 'Briefing', schedule: { type: 'daily', time: '08:00' }, enabled: true } });
  expect(new Date(r.job.nextRunAt).getTime()).toBe(new Date(2026, 11, 8, 8).getTime()); // 08:00 has passed today: tomorrow
  await expect(tools().schedule_job.run({ name: 'x', prompt: 'y', schedule: { type: 'daily', time: '25:00' } }, ctx)).rejects.toThrow('schedule');
});

test('update_job changes only the fields given, can pause and resume, and says what it changed', async () => {
  const ctx = { db, now } as any;
  const { job } = JSON.parse(await tools().schedule_job.run({ name: 'Briefing', prompt: 'Résume ma journée', schedule: { type: 'daily', time: '08:00' } }, ctx) as string);
  const moved = JSON.parse(await tools().update_job.run({ id: job.id, schedule: { type: 'weekly', day: 3, time: '18:30' } }, ctx) as string);
  expect(moved).toMatchObject({ action: 'updated', job: { id: job.id, name: 'Briefing', prompt: 'Résume ma journée', schedule: { type: 'weekly', day: 3, time: '18:30' }, enabled: true } });
  expect(new Date(moved.job.nextRunAt).getTime()).toBe(new Date(2026, 11, 9, 18, 30).getTime()); // next Wednesday
  expect(JSON.parse(await tools().update_job.run({ id: job.id, enabled: false }, ctx) as string).job.enabled).toBe(false);
  expect(JSON.parse(await tools().update_job.run({ id: job.id, enabled: true, name: 'Bilan' }, ctx) as string).job).toMatchObject({ enabled: true, name: 'Bilan' });
  await expect(tools().update_job.run({ id: job.id }, ctx)).rejects.toThrow('rien à modifier');
  await expect(tools().update_job.run({ id: job.id, schedule: { type: 'daily', time: '8h' } }, ctx)).rejects.toThrow('schedule');
  await expect(tools().update_job.run({ id: job.id, enabled: 'non' }, ctx)).rejects.toThrow('booléen');
  await expect(tools().update_job.run({ id: 999, name: 'x' }, ctx)).rejects.toThrow('introuvable');
});

test('saved settings that confirm schedule_job get update_job too (migration)', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { MIGRATIONS } = await import('../src/db.ts');
  const raw = new DatabaseSync(':memory:');
  raw.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT)");
  raw.prepare('INSERT INTO settings VALUES (?, ?)').run('confirmTools', JSON.stringify(['file_write', 'schedule_job']));
  const migration = MIGRATIONS.find((m) => m.includes("'update_job'"))!; // the settings migration, no longer the last one
  raw.exec(migration);
  raw.exec(migration); // running twice adds nothing
  expect(JSON.parse((raw.prepare("SELECT value_json FROM settings WHERE key = 'confirmTools'").get() as { value_json: string }).value_json))
    .toEqual(['file_write', 'schedule_job', 'update_job']);
  raw.prepare("UPDATE settings SET value_json = ? WHERE key = 'confirmTools'").run(JSON.stringify(['forget']));
  raw.exec(migration); // schedule_job not confirmed: the user's choice stays
  expect((raw.prepare("SELECT value_json FROM settings WHERE key = 'confirmTools'").get() as { value_json: string }).value_json).toBe('["forget"]');
  raw.close();
});

test('cancel_job says which job it cancelled, and fails on an unknown id', async () => {
  const ctx = { db, now } as any;
  const { job } = JSON.parse(await tools().schedule_job.run({ name: 'Veille', prompt: 'Cherche les nouveautés', schedule: { type: 'interval', minutes: 120 } }, ctx) as string);
  const r = JSON.parse(await tools().cancel_job.run({ id: job.id }, ctx) as string);
  expect(r).toMatchObject({ action: 'cancelled', job: { id: job.id, name: 'Veille' } });
  expect(listJobs(db)).toEqual([]);
  await expect(tools().cancel_job.run({ id: job.id }, ctx)).rejects.toThrow('introuvable');
});

import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { usageSummary } from '../src/routes/usage.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => { db.close(); });

const add = (model: string, cost: number, at: Date) =>
  db.prepare('INSERT INTO usage (conversation_id, model, prompt_tokens, completion_tokens, cost, created_at) VALUES (NULL,?,1,1,?,?)').run(model, cost, at.toISOString());

test('usageSummary fills empty days and groups by model', () => {
  const now = new Date(2026, 11, 4, 12, 0);
  add('a', 0.1, new Date(2026, 11, 4, 9, 0));
  add('b', 0.2, new Date(2026, 11, 4, 10, 0));
  add('a', 0.3, new Date(2026, 11, 2, 8, 0));
  add('old', 9, new Date(2026, 10, 20, 8, 0)); // outside window
  const s = usageSummary(db, 3, now);
  expect(s.byDay.map((d) => d.day)).toEqual(['2026-12-02', '2026-12-03', '2026-12-04']);
  expect(s.byDay[1].cost).toBe(0);
  expect(s.today).toBeCloseTo(0.3);
  expect(s.total).toBeCloseTo(0.6);
  expect(s.byModel.map((m) => m.model)).toEqual(['a', 'b']);
  expect(s.byModel[0]).toMatchObject({ calls: 2 });
});

test('day bucketing uses local time, not UTC', () => {
  const prev = process.env.TZ;
  process.env.TZ = 'Pacific/Auckland'; // UTC+13 in December: local 00:30 is the previous UTC day
  try {
    const now = new Date(2026, 11, 4, 12, 0);
    const at = new Date(2026, 11, 4, 0, 30);
    expect(at.toISOString().slice(0, 10)).toBe('2026-12-03');
    add('a', 0.5, at);
    const s = usageSummary(db, 2, now);
    expect(s.byDay).toEqual([{ day: '2026-12-03', cost: 0 }, { day: '2026-12-04', cost: 0.5 }]);
  } finally {
    if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev;
  }
});

test('GET /api/usage validates days and returns cap', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '' });
  for (const d of ['0', '366', 'x', '1.5', '']) expect((await app.inject(`/api/usage?days=${d}`)).statusCode).toBe(400);
  const ok = await app.inject('/api/usage');
  expect(ok.statusCode).toBe(200);
  expect(ok.json().byDay).toHaveLength(30);
  expect(ok.json().cap).toBe(1);
  expect((await app.inject('/api/usage?days=7')).json().byDay).toHaveLength(7);
});

test('settings 400 names the offending field', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '' });
  const r = await app.inject({ method: 'PUT', url: '/api/settings', payload: { temperature: 5 } });
  expect(r.json().field).toBe('temperature');
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { foo: 1 } })).json().field).toBe('foo');
});

import { afterEach, expect, test } from 'vitest';
import { openDb, recordUsage } from '../src/db.ts';
import { logActivity } from '../src/activity.ts';
import { createConversation } from '../src/conversations.ts';
import { collectImprovementObservations, persistImprovementObservations } from '../src/selfImprovement/analyzer.ts';
import { createImprovementCycle } from '../src/selfImprovement/repository.ts';

const dbs: ReturnType<typeof openDb>[] = [];
const makeDb = () => { const db = openDb(':memory:'); dbs.push(db); return db; };
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

test('collects aggregate signals without reading conversation content', () => {
  const db = makeDb();
  const start = new Date('2026-01-01T00:00:00.000Z');
  const end = new Date('2026-01-02T00:00:00.000Z');
  const conv = createConversation(db, { kind: 'chat', model: 'model-a', title: 'Private title' });
  recordUsage(db, { conversationId: conv.id, model: 'model-a', promptTokens: 100, completionTokens: 50, cost: 0.02 });
  db.prepare("UPDATE usage SET created_at=?").run('2026-01-01T12:00:00.000Z');
  db.prepare("UPDATE activity SET created_at=?,duration_ms=? WHERE kind='model'").run('2026-01-01T12:00:00.000Z', 120);
  logActivity(db, { conversationId: null, kind: 'tool', name: 'tool-x', status: 'error', durationMs: 80, input: 'SECRET PROMPT', output: 'SECRET RESULT' });
  db.prepare("UPDATE activity SET created_at=? WHERE status='error'").run('2026-01-01T12:01:00.000Z');
  const result = collectImprovementObservations(db, start, end);
  expect(result.activity).toMatchObject({ total: 2, errors: 1, refused: 0, errorRate: 0.5, averageDurationMs: 100 });
  expect(result.usage).toMatchObject({ calls: 1, promptTokens: 100, completionTokens: 50, costUsd: 0.02, byModel: [{ model: 'model-a', calls: 1, costUsd: 0.02 }] });
  expect(JSON.stringify(result)).not.toContain('SECRET');
  expect(JSON.stringify(result)).not.toContain('Private title');
});

test('persists aggregate observations only for an existing cycle', () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Mesurer les erreurs', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  const observations = collectImprovementObservations(db, new Date('2026-01-01T00:00:00.000Z'), new Date('2026-01-02T00:00:00.000Z'));
  persistImprovementObservations(db, cycle.id, observations);
  const rows = db.prepare('SELECT name,value,unit FROM improvement_metrics WHERE cycle_id=?').all(cycle.id) as Array<{name:string;value:number;unit:string}>;
  expect(rows.find(row => row.name === 'activity.error_rate')).toMatchObject({ value: 0, unit: 'ratio' });
  expect(rows.find(row => row.name === 'usage.cost_usd')).toMatchObject({ value: 0, unit: 'USD' });
  expect(() => persistImprovementObservations(db, 'missing-cycle', observations)).toThrow();
});

test('rejects invalid observation windows', () => {
  const db = makeDb();
  expect(() => collectImprovementObservations(db, new Date('invalid'))).toThrow(/Fenêtre/);
  expect(() => collectImprovementObservations(db, new Date('2026-02-01'), new Date('2026-01-01'))).toThrow(/Fenêtre/);
});

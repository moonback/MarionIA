import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { logActivity } from '../src/activity.ts';
import { createImprovementCycle, listImprovementAudit } from '../src/selfImprovement/repository.ts';
import { diagnoseImprovementCycle } from '../src/selfImprovement/diagnostic.ts';

const dbs: ReturnType<typeof openDb>[] = [];
const makeDb = () => { const db = openDb(':memory:'); dbs.push(db); return db; };
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

test('creates measurable objectives from aggregate error signals only', () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Diagnostiquer les erreurs', budgetUsd: 2 });
  if (typeof cycle === 'string') throw new Error(cycle);
  const since = new Date('2026-02-02T00:00:00.000Z');
  const until = new Date('2026-02-03T00:00:00.000Z');
  for (let i = 0; i < 20; i++) {
    logActivity(db, { conversationId: null, kind: 'tool', name: 'tool', status: i < 4 ? 'error' : 'ok',
      input: 'PRIVATE INPUT', output: 'PRIVATE OUTPUT' });
  }
  db.prepare('UPDATE activity SET created_at=?').run('2026-02-02T12:00:00.000Z');
  const result = diagnoseImprovementCycle(db, cycle.id, since, until);
  if (typeof result === 'string') throw new Error(result);
  expect(result.findings).toEqual(expect.arrayContaining([
    expect.objectContaining({ metric: 'activity.error_rate', current: 0.2, target: 0.16 }),
  ]));
  expect(result.objectivesCreated).toBe(1);
  const objectives = db.prepare('SELECT title,success_criteria_json,status FROM improvement_objectives WHERE cycle_id=?').all(cycle.id) as any[];
  expect(objectives).toHaveLength(1);
  expect(objectives[0].status).toBe('proposed');
  expect(JSON.stringify(objectives)).not.toContain('PRIVATE');
  expect(listImprovementAudit(db, cycle.id)[0].event).toBe('diagnostic.completed');
});

test('does not create objectives from insufficient samples and is idempotent for active objectives', () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Diagnostic prudent', budgetUsd: 2 });
  if (typeof cycle === 'string') throw new Error(cycle);
  const since = new Date('2026-02-02T00:00:00.000Z');
  const until = new Date('2026-02-03T00:00:00.000Z');
  logActivity(db, { conversationId: null, kind: 'tool', name: 'tool', status: 'error' });
  db.prepare('UPDATE activity SET created_at=?').run('2026-02-02T12:00:00.000Z');
  const first = diagnoseImprovementCycle(db, cycle.id, since, until);
  const second = diagnoseImprovementCycle(db, cycle.id, since, until);
  expect(typeof first).not.toBe('string');
  expect(typeof second).not.toBe('string');
  expect(db.prepare('SELECT COUNT(*) AS n FROM improvement_objectives WHERE cycle_id=?').get(cycle.id)).toMatchObject({ n: 0 });
});

test('refuses diagnostics for terminal cycles and invalid windows', () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Cycle terminé', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  db.prepare("UPDATE improvement_cycles SET status='completed' WHERE id=?").run(cycle.id);
  expect(diagnoseImprovementCycle(db, cycle.id, new Date('2026-01-02'), new Date('2026-01-01'))).toContain('diagnostic');
  expect(diagnoseImprovementCycle(db, cycle.id, new Date('2026-01-01'), new Date('2026-01-02'))).toContain('attente ou en cours');
});

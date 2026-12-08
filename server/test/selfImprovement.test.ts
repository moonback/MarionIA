import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { createImprovementCycle, getImprovementCycle, listImprovementAudit, listImprovementCycles, recordImprovementSpend, transitionImprovementCycle } from '../src/selfImprovement/repository.ts';

const dbs: ReturnType<typeof openDb>[] = [];
const makeDb = () => { const db = openDb(':memory:'); dbs.push(db); return db; };
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

test('persists a queued cycle and an immutable audit trail', () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Réduire les erreurs de planification', baseline: { errorRate: 0.12 }, budgetUsd: 2 });
  expect(typeof cycle).not.toBe('string');
  if (typeof cycle === 'string') return;
  expect(cycle).toMatchObject({ status: 'queued', budgetUsd: 2, spentUsd: 0, baseline: { errorRate: 0.12 } });
  expect(getImprovementCycle(db, cycle.id)?.id).toBe(cycle.id);
  expect(listImprovementCycles(db)).toHaveLength(1);
  expect(listImprovementAudit(db, cycle.id).map(event => event.event)).toEqual(['cycle.queued']);
  expect(() => db.prepare('UPDATE improvement_audit SET event=? WHERE id=1').run('tampered')).toThrow(/immutable/);
  expect(() => db.prepare('DELETE FROM improvement_audit WHERE id=1').run()).toThrow(/immutable/);
});

test('enforces one active cycle and valid lifecycle transitions', () => {
  const db = makeDb();
  const first = createImprovementCycle(db, { hypothesis: 'Test A', budgetUsd: 1 });
  if (typeof first === 'string') throw new Error(first);
  expect(createImprovementCycle(db, { hypothesis: 'Test B', budgetUsd: 1 })).toContain('déjà actif');
  const running = transitionImprovementCycle(db, first.id, 'running');
  expect(typeof running).not.toBe('string');
  expect(transitionImprovementCycle(db, first.id, 'queued')).toContain('Transition interdite');
  const paused = transitionImprovementCycle(db, first.id, 'paused');
  expect(typeof paused).not.toBe('string');
  const queued = transitionImprovementCycle(db, first.id, 'queued');
  expect(typeof queued).not.toBe('string');
  const completed = transitionImprovementCycle(db, first.id, 'running');
  if (typeof completed === 'string') throw new Error(completed);
  expect(transitionImprovementCycle(db, first.id, 'completed')).toMatchObject({ status: 'completed', finishedAt: expect.any(String) });
  expect(transitionImprovementCycle(db, first.id, 'queued')).toContain('Transition interdite');
});

test('validates hypothesis and budget', () => {
  const db = makeDb();
  expect(createImprovementCycle(db, { hypothesis: ' ', budgetUsd: 1 })).toContain('hypothèse');
  expect(createImprovementCycle(db, { hypothesis: 'ok', budgetUsd: 0 })).toContain('budget');
});

test('defaults the baseline and refuses spending beyond the cycle budget', () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Mesurer une amélioration', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  expect(cycle.baseline).toEqual({});
  expect(recordImprovementSpend(db, cycle.id, 0.6)).toBe(true);
  expect(getImprovementCycle(db, cycle.id)?.spentUsd).toBeCloseTo(0.6);
  expect(recordImprovementSpend(db, cycle.id, 0.5)).toBe(false);
  expect(recordImprovementSpend(db, cycle.id, -0.1)).toBe(false);
  expect(listImprovementAudit(db, cycle.id).map(event => event.event)).toEqual(['cycle.spend','cycle.spend','cycle.queued']);
});

test('accounts for model planning spend while a diagnostic cycle is paused', () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Planifier après diagnostic', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  transitionImprovementCycle(db, cycle.id, 'running');
  transitionImprovementCycle(db, cycle.id, 'paused');
  expect(recordImprovementSpend(db, cycle.id, 0.25)).toBe(true);
  expect(getImprovementCycle(db, cycle.id)?.spentUsd).toBeCloseTo(0.25);
});

test('database enforces one queued or running experiment per objective', () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Unicité des expériences', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  const at = new Date().toISOString();
  db.prepare(`INSERT INTO improvement_objectives
    (id,cycle_id,title,description,success_criteria_json,status,created_at,updated_at)
    VALUES ('objective-unique',?,'Objectif','Test','[]','proposed',?,?)`).run(cycle.id, at, at);
  const insert = db.prepare(`INSERT INTO improvement_experiments
    (id,cycle_id,objective_id,kind,status,input_json,cost_usd,created_at,updated_at)
    VALUES (?,?,'objective-unique','strategy','queued','{}',0,?,?)`);
  insert.run('experiment-first', cycle.id, at, at);
  expect(() => insert.run('experiment-second', cycle.id, at, at)).toThrow(/UNIQUE constraint failed/);
  db.prepare("UPDATE improvement_experiments SET status='rejected' WHERE id='experiment-first'").run();
  expect(() => insert.run('experiment-third', cycle.id, at, at)).not.toThrow();
});

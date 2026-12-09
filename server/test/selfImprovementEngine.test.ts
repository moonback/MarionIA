import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { createImprovementCycle, getImprovementCycle } from '../src/selfImprovement/repository.ts';
import { recoverInterruptedImprovementCycles, tickSelfImprovementQueue } from '../src/selfImprovement/engine.ts';
import { updateImprovementSchedulerSettings, activateImprovementKillSwitch } from '../src/selfImprovement/scheduler.ts';

const dbs: ReturnType<typeof openDb>[] = [];
const makeDb = () => { const db = openDb(':memory:'); dbs.push(db); return db; };
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

test('host tick runs aggregate-only diagnostic and completes a cycle with no findings', () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Check operational baseline', budgetUsd: 2 });
  if (typeof cycle === 'string') throw new Error(cycle);
  updateImprovementSchedulerSettings(db, { paused: false });
  const result = tickSelfImprovementQueue(db, new Date('2026-12-08T12:00:00.000Z'));
  expect(result).toMatchObject({ status: 'processed', cycleId: cycle.id, findings: 0, next: 'completed' });
  expect(getImprovementCycle(db, cycle.id)?.status).toBe('completed');
  expect(db.prepare("SELECT COUNT(*) AS count FROM improvement_audit WHERE cycle_id=? AND event='diagnostic.completed'").get(cycle.id)).toMatchObject({ count: 1 });
});

test('host tick refuses work while paused or kill switch is active', () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Must not run', budgetUsd: 2 });
  if (typeof cycle === 'string') throw new Error(cycle);
  expect(tickSelfImprovementQueue(db)).toMatchObject({ status: 'blocked' });
  updateImprovementSchedulerSettings(db, { paused: false });
  activateImprovementKillSwitch(db);
  expect(tickSelfImprovementQueue(db)).toMatchObject({ status: 'blocked' });
  expect(getImprovementCycle(db, cycle.id)?.status).toBe('queued');
});

test('server recovery pauses interrupted cycles without automatically resuming them', () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Interrupted cycle', budgetUsd: 2 });
  if (typeof cycle === 'string') throw new Error(cycle);
  db.prepare("UPDATE improvement_cycles SET status='running' WHERE id=?").run(cycle.id);
  expect(recoverInterruptedImprovementCycles(db, new Date('2026-12-08T12:00:00.000Z'))).toBe(1);
  expect(getImprovementCycle(db, cycle.id)).toMatchObject({ status: 'paused', error: 'Redémarrage du serveur : cycle suspendu et à reprendre explicitement.' });
  expect(recoverInterruptedImprovementCycles(db)).toBe(0);
  expect(db.prepare("SELECT COUNT(*) AS count FROM improvement_audit WHERE cycle_id=? AND event='cycle.recovered_after_restart'").get(cycle.id)).toMatchObject({ count: 1 });
});

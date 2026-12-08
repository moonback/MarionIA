import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { createImprovementCycle, recordImprovementSpend } from '../src/selfImprovement/repository.ts';
import {
  activateImprovementKillSwitch, claimNextImprovementCycle, getImprovementSchedulerStatus,
  resetImprovementKillSwitch, updateImprovementSchedulerSettings,
} from '../src/selfImprovement/scheduler.ts';

const dbs: ReturnType<typeof openDb>[] = [];
const makeDb = () => { const db = openDb(':memory:'); dbs.push(db); return db; };
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

test('scheduler is paused by default and exposes bounded global budgets', () => {
  const db = makeDb();
  expect(getImprovementSchedulerStatus(db)).toMatchObject({
    paused: true, killSwitch: false, dailyBudgetUsd: 5, monthlyBudgetUsd: 25,
    activeCycles: 0, canRun: false,
  });
  expect(updateImprovementSchedulerSettings(db, { paused: false, dailyBudgetUsd: 8, monthlyBudgetUsd: 40 }))
    .toMatchObject({ paused: false, dailyBudgetUsd: 8, monthlyBudgetUsd: 40 });
  expect(updateImprovementSchedulerSettings(db, { dailyBudgetUsd: 1001 })).toContain('budget');
  expect(getImprovementSchedulerStatus(db).killSwitch).toBe(false);
});

test('kill switch latches, forces pause, and reset never resumes automatically', () => {
  const db = makeDb();
  updateImprovementSchedulerSettings(db, { paused: false });
  expect(activateImprovementKillSwitch(db)).toMatchObject({ paused: true, killSwitch: true });
  expect(claimNextImprovementCycle(db)).toContain('kill switch');
  expect(resetImprovementKillSwitch(db)).toMatchObject({ paused: true, killSwitch: false });
  expect(getImprovementSchedulerStatus(db).canRun).toBe(false);
});

test('claims a queued cycle only when enabled and budgets remain', () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Test scheduler claim', budgetUsd: 2 });
  if (typeof cycle === 'string') throw new Error(cycle);
  expect(claimNextImprovementCycle(db)).toContain('pause');
  updateImprovementSchedulerSettings(db, { paused: false });
  expect(claimNextImprovementCycle(db)).toMatchObject({ id: cycle.id, status: 'running' });
  expect(claimNextImprovementCycle(db)).toBeNull();
  expect(getImprovementSchedulerStatus(db).activeCycles).toBe(1);
});

test('global daily and monthly spend stops further claims', () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Budget guard', budgetUsd: 2 });
  if (typeof cycle === 'string') throw new Error(cycle);
  expect(recordImprovementSpend(db, cycle.id, 1.5)).toBe(true);
  updateImprovementSchedulerSettings(db, { paused: false, dailyBudgetUsd: 1, monthlyBudgetUsd: 10 });
  expect(getImprovementSchedulerStatus(db).dailyRemainingUsd).toBe(0);
  expect(claimNextImprovementCycle(db)).toContain('Budget global');
});

test('daily budget counts spend time, not the cycle creation date', () => {
  const db = makeDb();
  const created = new Date('2026-12-07T23:55:00.000Z');
  const spent = new Date('2026-12-08T00:05:00.000Z');
  const cycle = createImprovementCycle(db, { hypothesis: 'Midnight boundary', budgetUsd: 2 }, created);
  if (typeof cycle === 'string') throw new Error(cycle);
  expect(recordImprovementSpend(db, cycle.id, 1.2, spent)).toBe(true);
  updateImprovementSchedulerSettings(db, { paused: false, dailyBudgetUsd: 1, monthlyBudgetUsd: 10 }, spent);
  expect(getImprovementSchedulerStatus(db, spent).dailySpentUsd).toBeCloseTo(1.2);
  expect(claimNextImprovementCycle(db, spent)).toContain('Budget global');
});

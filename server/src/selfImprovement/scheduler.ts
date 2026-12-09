import type { DatabaseSync } from 'node:sqlite';
import { appendImprovementAudit, getImprovementCycle } from './repository.ts';
import type { ImprovementCycle } from './types.ts';

export type ImprovementSchedulerSettings = {
  paused: boolean;
  killSwitch: boolean;
  dailyBudgetUsd: number;
  monthlyBudgetUsd: number;
};

const SETTINGS_KEY = 'scheduler.control.v1';
const DEFAULTS: ImprovementSchedulerSettings = {
  paused: true,
  killSwitch: false,
  dailyBudgetUsd: 5,
  monthlyBudgetUsd: 25,
};

const readSettings = (db: DatabaseSync): ImprovementSchedulerSettings => {
  const row = db.prepare('SELECT value_json FROM improvement_settings WHERE key=?').get(SETTINGS_KEY) as { value_json: string } | undefined;
  if (!row) return { ...DEFAULTS };
  try {
    const value = JSON.parse(row.value_json) as Partial<ImprovementSchedulerSettings>;
    return {
      paused: value.paused === true,
      killSwitch: value.killSwitch === true,
      dailyBudgetUsd: Number.isFinite(value.dailyBudgetUsd) ? Number(value.dailyBudgetUsd) : DEFAULTS.dailyBudgetUsd,
      monthlyBudgetUsd: Number.isFinite(value.monthlyBudgetUsd) ? Number(value.monthlyBudgetUsd) : DEFAULTS.monthlyBudgetUsd,
    };
  } catch { return { ...DEFAULTS }; }
};

const persist = (db: DatabaseSync, settings: ImprovementSchedulerSettings, now: Date, event: string) => {
  db.prepare(`INSERT INTO improvement_settings (key,value_json,updated_at) VALUES (?,?,?)
    ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`)
    .run(SETTINGS_KEY, JSON.stringify(settings), now.toISOString());
  appendImprovementAudit(db, null, event, settings, now);
};

const validBudget = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0.1 && value <= 1000;

export function getImprovementSchedulerStatus(db: DatabaseSync, now = new Date()) {
  const settings = readSettings(db);
  const day = new Date(now); day.setHours(0, 0, 0, 0);
  const month = new Date(now.getFullYear(), now.getMonth(), 1);
  const daily = db.prepare("SELECT COALESCE(SUM(json_extract(details_json,'$.costUsd')),0) AS spent FROM improvement_audit WHERE event IN ('cycle.spend','benchmark.cost_overrun') AND created_at>=?")
    .get(day.toISOString()) as { spent: number };
  const monthly = db.prepare("SELECT COALESCE(SUM(json_extract(details_json,'$.costUsd')),0) AS spent FROM improvement_audit WHERE event IN ('cycle.spend','benchmark.cost_overrun') AND created_at>=?")
    .get(month.toISOString()) as { spent: number };
  const active = db.prepare("SELECT COUNT(*) AS count FROM improvement_cycles WHERE status IN ('queued','running')")
    .get() as { count: number };
  return {
    ...settings,
    dailySpentUsd: daily.spent,
    monthlySpentUsd: monthly.spent,
    activeCycles: active.count,
    dailyRemainingUsd: Math.max(0, settings.dailyBudgetUsd - daily.spent),
    monthlyRemainingUsd: Math.max(0, settings.monthlyBudgetUsd - monthly.spent),
    canRun: !settings.paused && !settings.killSwitch &&
      daily.spent < settings.dailyBudgetUsd && monthly.spent < settings.monthlyBudgetUsd,
  };
}

/** Human-controlled scheduler settings. The kill switch is deliberately not writable here. */
export function updateImprovementSchedulerSettings(
  db: DatabaseSync,
  patch: { paused?: unknown; dailyBudgetUsd?: unknown; monthlyBudgetUsd?: unknown },
  now = new Date(),
): ImprovementSchedulerSettings | string {
  const current = readSettings(db);
  if (patch.paused !== undefined && typeof patch.paused !== 'boolean') return 'paused doit être booléen.';
  if (patch.dailyBudgetUsd !== undefined && !validBudget(patch.dailyBudgetUsd)) return 'Le budget journalier doit être compris entre 0,1 et 1 000 $.';
  if (patch.monthlyBudgetUsd !== undefined && !validBudget(patch.monthlyBudgetUsd)) return 'Le budget mensuel doit être compris entre 0,1 et 1 000 $.';
  const next = {
    ...current,
    ...(patch.paused === undefined ? {} : { paused: patch.paused as boolean }),
    ...(patch.dailyBudgetUsd === undefined ? {} : { dailyBudgetUsd: patch.dailyBudgetUsd as number }),
    ...(patch.monthlyBudgetUsd === undefined ? {} : { monthlyBudgetUsd: patch.monthlyBudgetUsd as number }),
  };
  db.exec('BEGIN');
  try { persist(db, next, now, 'scheduler.settings_updated'); db.exec('COMMIT'); }
  catch (error) { db.exec('ROLLBACK'); throw error; }
  return next;
}

/** Latching the kill switch is one-way through this operation; only the explicit reset endpoint can clear it. */
export function activateImprovementKillSwitch(db: DatabaseSync, now = new Date()): ImprovementSchedulerSettings {
  const next = { ...readSettings(db), paused: true, killSwitch: true };
  db.exec('BEGIN');
  try {
    persist(db, next, now, 'scheduler.kill_switch_activated');
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return next;
}

/** Explicit operator reset; no scheduler/agent code path calls this function. */
export function resetImprovementKillSwitch(db: DatabaseSync, now = new Date()): ImprovementSchedulerSettings {
  const next = { ...readSettings(db), paused: true, killSwitch: false };
  db.exec('BEGIN');
  try {
    persist(db, next, now, 'scheduler.kill_switch_reset');
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return next;
}

/**
 * Claims at most one queued cycle. This is a durable scheduler primitive, not an experiment
 * executor: the host must explicitly invoke it and then run the separately guarded pipeline.
 */
export function claimNextImprovementCycle(db: DatabaseSync, now = new Date()): ImprovementCycle | string | null {
  db.exec('BEGIN IMMEDIATE');
  try {
    const status = getImprovementSchedulerStatus(db, now);
    if (status.paused || status.killSwitch) {
      db.exec('ROLLBACK');
      return 'Ordonnanceur en pause ou kill switch actif.';
    }
    if (status.dailyRemainingUsd <= 0 || status.monthlyRemainingUsd <= 0) {
      db.exec('ROLLBACK');
      return 'Budget global journalier ou mensuel épuisé.';
    }
    const row = db.prepare("SELECT id FROM improvement_cycles WHERE status='queued' ORDER BY created_at,id LIMIT 1").get() as { id: string } | undefined;
    if (!row) {
      db.exec('ROLLBACK');
      return null;
    }
    const cycle = getImprovementCycle(db, row.id);
    if (!cycle || cycle.budgetUsd - cycle.spentUsd <= 0) {
      db.exec('ROLLBACK');
      return 'Le budget du cycle est épuisé.';
    }
    const at = now.toISOString();
    const update = db.prepare("UPDATE improvement_cycles SET status='running',updated_at=?,started_at=COALESCE(started_at,?),finished_at=NULL,error=NULL WHERE id=? AND status='queued'")
      .run(at, at, row.id);
    if (Number(update.changes) !== 1) {
      db.exec('ROLLBACK');
      return 'Le cycle a déjà été pris en charge par un autre ordonnanceur.';
    }
    appendImprovementAudit(db, row.id, 'cycle.transition', { from: 'queued', to: 'running', scheduler: true }, now);
    db.exec('COMMIT');
    return getImprovementCycle(db, row.id);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

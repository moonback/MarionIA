import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { IMPROVEMENT_CYCLE_TRANSITIONS, type CreateImprovementCycleInput, type ImprovementAuditEvent, type ImprovementCycle, type ImprovementCycleStatus } from './types.ts';

const parse = <T>(value: string, fallback: T): T => { try { return JSON.parse(value) as T; } catch { return fallback; } };
const mapCycle = (row: any): ImprovementCycle => ({
  id: row.id, status: row.status, hypothesis: row.hypothesis, baseline: parse(row.baseline_json, {}),
  budgetUsd: row.budget_usd, spentUsd: row.spent_usd + (row.overrun_usd ?? 0), createdAt: row.created_at, updatedAt: row.updated_at,
  startedAt: row.started_at, finishedAt: row.finished_at, error: row.error,
});

export function createImprovementCycle(db: DatabaseSync, input: CreateImprovementCycleInput, now = new Date()): ImprovementCycle | string {
  const hypothesis = input.hypothesis.trim();
  if (!hypothesis || hypothesis.length > 4000) return 'L’hypothèse est obligatoire et limitée à 4 000 caractères.';
  if (!Number.isFinite(input.budgetUsd) || input.budgetUsd <= 0 || input.budgetUsd > 100) return 'Le budget doit être compris entre 0 et 100 $.';
  const baseline = input.baseline ?? {};
  if (typeof baseline !== 'object' || Array.isArray(baseline)) return 'La baseline doit être un objet JSON.';
  const id = randomUUID(), at = now.toISOString();
  db.exec('BEGIN');
  try {
    db.prepare("INSERT INTO improvement_cycles (id,status,hypothesis,baseline_json,budget_usd,created_at,updated_at) VALUES (?,'queued',?,?,?,?,?)")
      .run(id, hypothesis, JSON.stringify(baseline), input.budgetUsd, at, at);
    appendImprovementAudit(db, id, 'cycle.queued', { budgetUsd: input.budgetUsd }, now);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    if (String(error).includes('improvement_one_active_cycle')) return 'Un cycle d’amélioration est déjà actif.';
    throw error;
  }
  return getImprovementCycle(db, id)!;
}

export function getImprovementCycle(db: DatabaseSync, id: string): ImprovementCycle | null {
  const row = db.prepare('SELECT * FROM improvement_cycles WHERE id=?').get(id) as any;
  return row ? mapCycle(row) : null;
}

export function listImprovementCycles(db: DatabaseSync, limit = 50): ImprovementCycle[] {
  const safeLimit = Number.isInteger(limit) ? Math.max(1, Math.min(100, limit)) : 50;
  return (db.prepare('SELECT * FROM improvement_cycles ORDER BY created_at DESC,id DESC LIMIT ?').all(safeLimit) as any[]).map(mapCycle);
}

export function transitionImprovementCycle(db: DatabaseSync, id: string, next: ImprovementCycleStatus, now = new Date(), error: string | null = null): ImprovementCycle | string {
  const current = getImprovementCycle(db, id);
  if (!current) return 'Cycle introuvable.';
  if (!IMPROVEMENT_CYCLE_TRANSITIONS[current.status].includes(next)) return `Transition interdite : ${current.status} → ${next}.`;
  const at = now.toISOString();
  const startedAt = next === 'running' ? (current.startedAt ?? at) : current.startedAt;
  const finishedAt = ['completed','failed','cancelled'].includes(next) ? at : null;
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE improvement_cycles SET status=?,updated_at=?,started_at=?,finished_at=?,error=? WHERE id=?')
      .run(next, at, startedAt, finishedAt, error, id);
    appendImprovementAudit(db, id, 'cycle.transition', { from: current.status, to: next, error }, now);
    db.exec('COMMIT');
  } catch (cause) {
    db.exec('ROLLBACK');
    if (String(cause).includes('improvement_one_active_cycle')) return 'Un autre cycle est déjà actif.';
    throw cause;
  }
  return getImprovementCycle(db, id)!;
}

/** Charge an experiment against a queued, running or diagnostically paused cycle budget atomically. */
export function recordImprovementSpend(db: DatabaseSync, id: string, costUsd: number, now = new Date()): boolean {
  if (!Number.isFinite(costUsd) || costUsd < 0) return false;
  db.exec('BEGIN');
  try {
    const result = db.prepare('UPDATE improvement_cycles SET spent_usd=spent_usd+?,updated_at=? WHERE id=? AND status IN (\'queued\',\'running\',\'paused\') AND spent_usd+overrun_usd+?<=budget_usd')
      .run(costUsd, now.toISOString(), id, costUsd);
    if (Number(result.changes) !== 1) {
      db.exec('ROLLBACK');
      return false;
    }
    appendImprovementAudit(db, id, 'cycle.spend', { costUsd }, now);
    db.exec('COMMIT');
    return true;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function recordImprovementOverrun(db: DatabaseSync, id: string, costUsd: number, now = new Date()): boolean {
  if (!Number.isFinite(costUsd) || costUsd < 0) return false;
  db.exec('BEGIN');
  try {
    const result = db.prepare("UPDATE improvement_cycles SET overrun_usd=overrun_usd+?,updated_at=? WHERE id=? AND status IN ('queued','running','paused')")
      .run(costUsd, now.toISOString(), id);
    if (Number(result.changes) !== 1) { db.exec('ROLLBACK'); return false; }
    appendImprovementAudit(db, id, 'cycle.spend', { costUsd, overBudget: true }, now);
    db.exec('COMMIT');
    return true;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

export function appendImprovementAudit(db: DatabaseSync, cycleId: string | null, event: string, details: Record<string, unknown> = {}, now = new Date()): void {
  if (!event.trim() || event.length > 120) throw new Error('Nom d’événement d’audit invalide.');
  db.prepare('INSERT INTO improvement_audit (cycle_id,event,details_json,created_at) VALUES (?,?,?,?)')
    .run(cycleId, event, JSON.stringify(details), now.toISOString());
}

export function listImprovementAudit(db: DatabaseSync, cycleId: string | null, limit = 100): ImprovementAuditEvent[] {
  const safeLimit = Number.isInteger(limit) ? Math.max(1, Math.min(500, limit)) : 100;
  const rows = cycleId === null
    ? db.prepare('SELECT * FROM improvement_audit ORDER BY id DESC LIMIT ?').all(safeLimit)
    : db.prepare('SELECT * FROM improvement_audit WHERE cycle_id=? ORDER BY id DESC LIMIT ?').all(cycleId, safeLimit);
  return (rows as any[]).map(row => ({ id: row.id, cycleId: row.cycle_id, event: row.event, details: parse(row.details_json, {}), createdAt: row.created_at }));
}

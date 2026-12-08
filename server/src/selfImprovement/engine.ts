import type { DatabaseSync } from 'node:sqlite';
import { diagnoseImprovementCycle } from './diagnostic.ts';
import { appendImprovementAudit, transitionImprovementCycle } from './repository.ts';
import { claimNextImprovementCycle, getImprovementSchedulerStatus } from './scheduler.ts';

export type SelfImprovementQueueDeps = {
  db: DatabaseSync;
  now?: () => Date;
  intervalMs?: number;
};

export type SelfImprovementTickResult =
  | { status: 'idle' }
  | { status: 'blocked'; reason: string }
  | { status: 'processed'; cycleId: string; findings: number; next: 'completed' | 'paused' | 'failed' };

export function recoverInterruptedImprovementCycles(db: DatabaseSync, now = new Date()): number {
  const rows = db.prepare("SELECT id FROM improvement_cycles WHERE status='running' ORDER BY created_at,id").all() as { id: string }[];
  if (!rows.length) return 0;
  for (const row of rows) {
    const result = transitionImprovementCycle(db, row.id, 'paused', now, 'Redémarrage du serveur : cycle suspendu et à reprendre explicitement.');
    if (typeof result === 'string') throw new Error(result);
    appendImprovementAudit(db, row.id, 'cycle.recovered_after_restart', { automaticResume: false }, now);
  }
  return rows.length;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * First host-driven pipeline stage: aggregate-only diagnostics.
 * It never invokes an LLM, runs tools, executes code, or deploys a candidate.
 * Findings pause the cycle for the still-unimplemented experiment runtime.
 */
export function tickSelfImprovementQueue(db: DatabaseSync, now = new Date()): SelfImprovementTickResult {
  const before = getImprovementSchedulerStatus(db, now);
  if (!before.canRun) return { status: 'blocked', reason: before.killSwitch ? 'Kill switch actif.' : before.paused ? 'Ordonnanceur en pause.' : 'Budget global épuisé.' };

  const cycle = claimNextImprovementCycle(db, now);
  if (cycle === null) return { status: 'idle' };
  if (typeof cycle === 'string') return { status: 'blocked', reason: cycle };

  try {
    const until = now;
    const since = new Date(until.getTime() - 24 * 60 * 60 * 1000);
    const diagnostic = diagnoseImprovementCycle(db, cycle.id, since, until);
    if (typeof diagnostic === 'string') throw new Error(diagnostic);
    const next = diagnostic.findings.length > 0 ? 'paused' : 'completed';
    const reason = next === 'paused'
      ? 'Diagnostic terminé : objectifs détectés. Exécution des expériences indisponible tant que le runtime isolé n’est pas audité.'
      : null;
    const transition = transitionImprovementCycle(db, cycle.id, next, now, reason);
    if (typeof transition === 'string') throw new Error(transition);
    appendImprovementAudit(db, cycle.id, 'cycle.diagnostic_stage_completed', {
      findings: diagnostic.findings.length, objectivesCreated: diagnostic.objectivesCreated,
      next, executionStarted: false,
    }, now);
    return { status: 'processed', cycleId: cycle.id, findings: diagnostic.findings.length, next };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 1500);
    transitionImprovementCycle(db, cycle.id, 'failed', now, message);
    appendImprovementAudit(db, cycle.id, 'cycle.pipeline_failed', { stage: 'diagnostic', error: message }, now);
    return { status: 'processed', cycleId: cycle.id, findings: 0, next: 'failed' };
  }
}

export function startSelfImprovementQueue(deps: SelfImprovementQueueDeps): () => void {
  const now = deps.now ?? (() => new Date());
  recoverInterruptedImprovementCycles(deps.db, now());
  const intervalMs = Number.isInteger(deps.intervalMs) ? Math.max(1000, Math.min(60000, deps.intervalMs!)) : 5000;
  let busy = false;
  let stopped = false;
  const tick = () => {
    if (busy || stopped) return;
    busy = true;
    try {
      const result = tickSelfImprovementQueue(deps.db, now());
      if (result.status === 'processed' || result.status === 'blocked') {
        // Keep operational logs free of conversation content and prompts.
        if (result.status === 'blocked' && result.reason !== 'Ordonnanceur en pause.') {
          process.stderr.write('[self-improvement] ' + result.reason + '\\n');
        }
      }
    } catch (error) {
      process.stderr.write('[self-improvement] queue tick failed: ' + (error instanceof Error ? error.message : String(error)) + '\\n');
    } finally { busy = false; }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  tick();
  return () => { stopped = true; clearInterval(timer); };
}
